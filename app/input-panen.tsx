import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Image,
  Platform,
  Modal,
  KeyboardAvoidingView,
} from 'react-native';
import { useRouter, useNavigation } from 'expo-router';
import { useAuth } from '@/contexts/AuthContext';
import { getDbClient } from '@/lib/db';
import { useOfflineData, runCommand, runQuery, syncHarvestQueue, syncMasterData } from '@/lib/offline';
import { uploadHarvestPhoto } from '@/lib/imagekit';
import { EXISTING_HARVEST_SQL, existingHarvestParams } from '@/lib/harvest-match';
import { ChevronLeft, Save, X, Check, Calendar, Image as ImageIcon, WifiOff } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import NetInfo from '@react-native-community/netinfo';
import * as SQLite from 'expo-sqlite';

import { useTranslation } from 'react-i18next';
import Dropdown from '@/components/Dropdown';

interface Divisi {
  id: string;
  name: string;
  estate_name: string;
}

interface Blok {
  id: string;
  name: string;
  tahun_tanam: number;
}

interface Pemanen {
  id: string;
  operator_code: string;
  name: string;
  gang_id: string | null;
}

interface TPH {
  id: string;
  blok_id: string;
  nomor_tph: string;
}

const toLocalIsoDate = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const isIsoDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
};

const parseWholeNumber = (value: string) => {
  const trimmed = value.trim();
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
};

interface Gang {
  id: string;
  name: string;
}

const getPhotoExtension = (mimeType: string | null, uri: string | null) => {
  if (mimeType?.includes('png')) return 'png';
  if (mimeType?.includes('webp')) return 'webp';
  if (mimeType?.includes('heic')) return 'heic';
  if (mimeType?.includes('heif')) return 'heif';
  const ext = uri?.split('?')[0].split('.').pop()?.toLowerCase();
  if (ext && ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'].includes(ext)) {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  return 'jpg';
};

const inferPhotoMimeType = (asset: ImagePicker.ImagePickerAsset) => {
  if (asset.mimeType) return asset.mimeType;
  const name = asset.fileName || asset.uri || '';
  const ext = name.split('?')[0].split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    default:
      return 'image/jpeg';
  }
};

const PHOTO_MEDIA_TYPES: ImagePicker.MediaType[] = ['images'];

const errorMessageOf = (error: unknown) => String((error as { message?: string })?.message || error || '');

const isPermissionError = (error: unknown) => {
  const message = errorMessageOf(error).toLowerCase();
  return message.includes('permission') || message.includes('rejected');
};

const isCameraAppMissing = (error: unknown) => {
  const message = errorMessageOf(error).toLowerCase();
  return message.includes('resolve activity') || message.includes('no activity found') || message.includes('activitynotfound');
};

const isStoredHarvestPhoto = (uri: string | null) => !!uri && uri.includes(`${FileSystem.documentDirectory || ''}harvest_photos/`);

// Crop (`allowsEditing`) and in-picker base64 are the two options that fail on a
// subset of devices: the Android crop activity throws when it cannot read the
// camera URI, and base64 encoding runs out of memory on low-RAM phones.
// Ask for a compressed file first, then retry as a raw copy if compression throws.
const buildPickerOptions = (quality: number): ImagePicker.ImagePickerOptions => ({
  mediaTypes: PHOTO_MEDIA_TYPES,
  allowsEditing: false,
  quality,
  base64: !FileSystem.documentDirectory,
  exif: false,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
});

const launchPickerResilient = async (
  launch: (options: ImagePicker.ImagePickerOptions) => Promise<ImagePicker.ImagePickerResult>
) => {
  try {
    return await launch(buildPickerOptions(0.5));
  } catch (error) {
    if (isPermissionError(error) || isCameraAppMissing(error)) {
      throw error;
    }
    console.warn('Compressed photo capture failed, retrying without recompression:', error);
    return await launch(buildPickerOptions(1));
  }
};

const persistPickedPhoto = async (asset: ImagePicker.ImagePickerAsset) => {
  const mimeType = inferPhotoMimeType(asset);
  if (!FileSystem.documentDirectory) {
    return { path: asset.uri, mimeType, persisted: false };
  }

  const extension = getPhotoExtension(mimeType, asset.uri);
  const filename = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${extension}`;
  const harvestDir = `${FileSystem.documentDirectory}harvest_photos/`;
  const dirInfo = await FileSystem.getInfoAsync(harvestDir);
  if (!dirInfo.exists) {
    await FileSystem.makeDirectoryAsync(harvestDir, { intermediates: true });
  }

  const destPath = `${harvestDir}${filename}`;
  if (asset.base64) {
    await FileSystem.writeAsStringAsync(destPath, asset.base64, { encoding: 'base64' });
  } else {
    try {
      await FileSystem.copyAsync({ from: asset.uri, to: destPath });
    } catch (copyError) {
      // Some OEM cameras hand back a content URI that copyAsync cannot read.
      const base64 = await FileSystem.readAsStringAsync(asset.uri, { encoding: 'base64' });
      if (!base64) throw copyError;
      await FileSystem.writeAsStringAsync(destPath, base64, { encoding: 'base64' });
    }
  }

  const savedInfo = await FileSystem.getInfoAsync(destPath);
  if (!savedInfo.exists || (typeof savedInfo.size === 'number' && savedInfo.size <= 0)) {
    throw new Error('Photo file is empty after saving');
  }

  return { path: destPath, mimeType, persisted: true };
};

const getFormattedDate = (dateString: string) => {
  if (!dateString) return '';
  const date = new Date(dateString);
  const dateStr = date.toLocaleDateString('id-ID', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const timeStr = new Date().toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${dateStr}, Waktu: ${timeStr}`;
};

export default function InputPanenScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const navigation = useNavigation();
  const { profile, session, user, loading: authLoading } = useAuth();
  const { isOffline, getDivisi, getGang, getBlok, getPemanen, getTPH, clearCache } = useOfflineData();
  const isOfflineRef = useRef(isOffline);
  useEffect(() => {
    isOfflineRef.current = isOffline;
  }, [isOffline]);
  const [loading, setLoading] = useState(false);
  const [isFetchingData, setIsFetchingData] = useState(false); // State for loading indicator
  const scrollViewRef = useRef<ScrollView>(null);
  const dataCache = useRef<Record<string, {
    gang: Gang[],
    blok: Blok[],
    pemanen: Pemanen[],
    tph: TPH[]
  }>>({});
  const [divisiList, setDivisiList] = useState<Divisi[]>([]);
  const [blokList, setBlokList] = useState<Blok[]>([]);
  const [pemanenList, setPemanenList] = useState<Pemanen[]>([]);
  const [tphList, setTphList] = useState<TPH[]>([]);
  const [gangList, setGangList] = useState<Gang[]>([]);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const photoUriRef = useRef<string | null>(null);
  const photoRetainedRef = useRef(false);
  useEffect(() => {
    photoUriRef.current = photoUri;
  }, [photoUri]);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [isMasterBootstrapping, setIsMasterBootstrapping] = useState(true);
  const activeDivisiRef = useRef<string>('');
  const masterCacheRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [formData, setFormData] = useState({
    tanggal: toLocalIsoDate(),
    divisi_id: profile?.divisi_id || '',
    tahun_tanam: '',
    gang_id: '',
    blok_id: '',
    pemanen_id: '',
    tph_id: '',
    rotasi: '',
    nomor_panen: '',
    hasil_panen_bjd: '',
    jumlah_brondolan_kg: '',
    bjr: '',
    buah_masak: '',
    buah_mentah: '',
    buah_mengkal: '',
    overripe: '',
    abnormal: '',
    buah_busuk: '',
    tangkai_panjang: '',
    jangkos: '',
    keterangan: '',
  });

  const loadDivisiData: (divisiId: string, options?: { forceRefresh?: boolean; forceOffline?: boolean }) => Promise<void> = useCallback(async (divisiId: string, options?: { forceRefresh?: boolean; forceOffline?: boolean }) => {
    if (!divisiId) return;

    if (!options?.forceRefresh && dataCache.current[divisiId]) {
      console.log('Loading data from cache for divisi:', divisiId);
      const cached = dataCache.current[divisiId];
      setGangList(cached.gang);
      setBlokList(cached.blok);
      setPemanenList(cached.pemanen);
      setTphList(cached.tph);
      return;
    }

    setIsFetchingData(true);
    try {
      console.log('Loading data for divisi:', divisiId, 'forceOffline:', options?.forceOffline);

      // Use the new hook methods with forceOffline parameter for immediate offline data
      const [newGangList, newBlokList, newPemanenList, newTphList] = await Promise.all([
        getGang(divisiId, { forceOffline: options?.forceOffline }),
        getBlok(divisiId, { forceOffline: options?.forceOffline }),
        getPemanen(divisiId, { forceOffline: options?.forceOffline }),
        getTPH(divisiId, undefined, { forceOffline: options?.forceOffline })
      ]);

      setGangList(newGangList);
      setBlokList(newBlokList);
      setPemanenList(newPemanenList);
      setTphList(newTphList);

      dataCache.current[divisiId] = {
        gang: newGangList,
        blok: newBlokList,
        pemanen: newPemanenList,
        tph: newTphList
      };

      console.log('Loaded data:', {
        gang: newGangList.length,
        blok: newBlokList.length,
        pemanen: newPemanenList.length,
        tph: newTphList.length,
      });
    } catch (error) {
      console.error('Error loading divisi data:', error);
      Alert.alert(
        'Error Loading Data',
        'Gagal memuat data divisi. Silakan coba lagi.',
        [
          { text: 'Batal', style: 'cancel' },
          { text: 'Coba Lagi', onPress: () => loadDivisiData(divisiId, { forceRefresh: true, forceOffline: options?.forceOffline }) }
        ]
      );
    } finally {
      setIsFetchingData(false);
    }
  }, [getGang, getBlok, getPemanen, getTPH]);

  const loadDivisiList = useCallback(async (options?: { forceOffline?: boolean }) => {
    try {
      const divisiData = await getDivisi(options);
      console.log('Loaded divisi:', divisiData?.length);
      setDivisiList(divisiData as any[]);
    } catch (error) {
      console.error('Error loading divisi list:', error);
    }
  }, [getDivisi]);

  const clearMasterDataCache = () => {
    dataCache.current = {};
  };

  const refreshMasterDataForForm: () => Promise<void> = useCallback(async () => {
    clearMasterDataCache();
    await loadDivisiList({ forceOffline: isOfflineRef.current });
    const targetDivisiId = activeDivisiRef.current || profile?.divisi_id;
    if (targetDivisiId) {
      await loadDivisiData(targetDivisiId, { forceRefresh: true, forceOffline: isOfflineRef.current });
    }
  }, [loadDivisiData, loadDivisiList, profile?.divisi_id]);
  // isOffline intentionally NOT in deps — tracked via isOfflineRef to prevent
  // this callback (and the sync useEffect) from re-running on every connectivity change.

  useEffect(() => {
    activeDivisiRef.current = formData.divisi_id || profile?.divisi_id || '';
  }, [formData.divisi_id, profile?.divisi_id]);

  useEffect(() => {
    let reconnectDebounceTimer: ReturnType<typeof setTimeout> | null = null;

    // Initial sync — load local data first, then sync in background
    const performInitialSync = async () => {
      // Load local data immediately so UI is ready before network calls
      try {
        await refreshMasterDataForForm();
      } catch (refreshError) {
        console.error('Initial refresh master data failed:', refreshError);
      } finally {
        setIsMasterBootstrapping(false);
      }

      // Background sync after UI is populated
      try {
        await syncMasterData();
        clearCache(); // Invalidate Neon DB in-memory cache so next read is fresh
      } catch (err) {
        console.error('Initial sync master failed:', err);
      }

      try {
        await syncHarvestQueue();
      } catch (err) {
        console.error('Initial sync queue failed:', err);
      }
    };

    performInitialSync();

    // Trigger sync when connection is restored — debounced to fire only once
    const unsubscribeNet = NetInfo.addEventListener((state: any) => {
      if (state.isConnected) {
        if (reconnectDebounceTimer) clearTimeout(reconnectDebounceTimer);
        reconnectDebounceTimer = setTimeout(async () => {
          console.log('Connection restored, triggering sync...');
          try {
            await syncMasterData();
            clearCache(); // Ensure no stale Neon cache is used after sync
            await refreshMasterDataForForm();
          } catch (err) {
            console.error('Auto-sync master after reconnect failed:', err);
          }
          try {
            await syncHarvestQueue();
          } catch (err) {
            console.error('Auto-sync queue after reconnect failed:', err);
          }
        }, 2000);
      }
    });

    // Set up periodic sync every 5 minutes
    const syncInterval = setInterval(async () => {
      const state = await NetInfo.fetch();
      if (state.isConnected) {
        console.log('Performing periodic background sync...');
        try {
          await syncMasterData();
        } catch (err) {
          console.error('Periodic master sync failed:', err);
        }
        try {
          await syncHarvestQueue();
        } catch (err) {
          console.error('Periodic queue sync failed:', err);
        }
      }
    }, 5 * 60 * 1000); // 5 minutes

    return () => {
      clearInterval(syncInterval);
      unsubscribeNet();
      if (reconnectDebounceTimer) clearTimeout(reconnectDebounceTimer);
    };
  }, [refreshMasterDataForForm]);

  useEffect(() => {
    const subscription = SQLite.addDatabaseChangeListener((event: any) => {
      if (isMasterBootstrapping) return;
      if (event?.databaseName !== 'offline.db') return;
      if (!['divisi', 'gang', 'blok', 'pemanen', 'tph'].includes(event?.tableName)) return;

      if (masterCacheRefreshTimerRef.current) {
        clearTimeout(masterCacheRefreshTimerRef.current);
      }

      masterCacheRefreshTimerRef.current = setTimeout(() => {
        clearCache(); // Clear Neon DB cache before refresh so UI reads freshest source
        refreshMasterDataForForm().catch((error) => {
          console.error('Error refreshing master cache after db change:', error);
        });
      }, 250);
    });

    return () => {
      if (masterCacheRefreshTimerRef.current) {
        clearTimeout(masterCacheRefreshTimerRef.current);
        masterCacheRefreshTimerRef.current = null;
      }
      subscription.remove();
    };
  }, [isMasterBootstrapping, refreshMasterDataForForm]);

  useEffect(() => {
    if (isMasterBootstrapping) return;
    console.log('InputPanenScreen mounted v2 (Neon DB Upload Active)', profile);
    loadDivisiList();

    // Load data divisi user saat mount
    const divisiId = formData.divisi_id || profile?.divisi_id;
    if (divisiId) {
      if (!formData.divisi_id && profile?.divisi_id) {
        setFormData(prev => ({ 
          ...prev, 
          divisi_id: profile.divisi_id!,
          gang_id: profile.gang_id || prev.gang_id 
        }));
      }
      loadDivisiData(divisiId);
    }
  }, [isMasterBootstrapping, profile, loadDivisiData, loadDivisiList, formData.divisi_id]);

  useEffect(() => {
    if (isMasterBootstrapping) return;
    // Load data ketika divisi berubah
    if (formData.divisi_id && formData.divisi_id !== profile?.divisi_id) {
      loadDivisiData(formData.divisi_id);
    }
  }, [isMasterBootstrapping, formData.divisi_id, loadDivisiData, profile?.divisi_id]);

  const saveToOfflineQueue = async (finalBlokIds: string[], userId: string, remotePhotoUrl?: string | null) => {
    const jjg = parseWholeNumber(formData.hasil_panen_bjd);
    if (jjg == null || jjg <= 0) {
      throw new Error(t('input.error.wholeBunches'));
    }
    const bjr = parseInt(formData.bjr) || 0;
    const bjd = jjg * bjr;

    let localPhotoPath: string | null = null;
    if (photoUri || photoBase64) {
      try {
        if (isStoredHarvestPhoto(photoUri) && photoUri) {
          const savedInfo = await FileSystem.getInfoAsync(photoUri);
          if (!savedInfo.exists || (typeof savedInfo.size === 'number' && savedInfo.size <= 0)) {
            throw new Error('Photo file is empty after saving');
          }
          localPhotoPath = photoUri;
        } else {
          const extension = getPhotoExtension(photoMimeType, photoUri);
          const filename = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${extension}`;
          const harvestDir = `${FileSystem.documentDirectory || ''}harvest_photos/`;

          const dirInfo = await FileSystem.getInfoAsync(harvestDir);
          if (!dirInfo.exists) {
            await FileSystem.makeDirectoryAsync(harvestDir, { intermediates: true });
          }

          const destPath = harvestDir + filename;
          if (photoBase64) {
            await FileSystem.writeAsStringAsync(destPath, photoBase64, {
              encoding: 'base64',
            });
          } else if (photoUri) {
            await FileSystem.copyAsync({
              from: photoUri,
              to: destPath,
            });
          }

          const savedInfo = await FileSystem.getInfoAsync(destPath);
          if (!savedInfo.exists || (typeof savedInfo.size === 'number' && savedInfo.size <= 0)) {
            throw new Error('Photo file is empty after saving');
          }
          localPhotoPath = destPath;
        }
        console.log('Photo saved to local storage:', localPhotoPath);
      } catch (photoError) {
        console.error('Error saving photo to local storage:', photoError);
        // Never silently drop a photo. Abort the save so the user can retry.
        throw new Error(t('input.error.photoSaveFailed'));
      }
    }

    for (const blokId of finalBlokIds) {
         await runCommand(`
             INSERT INTO harvest_records_queue (
                 tanggal, divisi_id, blok_id, pemanen_id, tph_id, rotasi,
                 hasil_panen_bjd, bjr, buah_masak, buah_mentah, buah_mengkal,
                 overripe, abnormal, buah_busuk, tangkai_panjang, jangkos,
                 keterangan, status, created_by, nomor_panen, jumlah_jjg,
                 foto_path, foto_mime_type, jumlah_brondolan_kg, sync_error
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         `, [
             formData.tanggal || '',
             formData.divisi_id || '',
             blokId || '',
             formData.pemanen_id || '',
             formData.tph_id || null,
             parseInt(formData.rotasi) || 0,
             bjd || 0,
             bjr || 0,
             parseInt(formData.buah_masak) || 0,
             parseInt(formData.buah_mentah) || 0,
             parseInt(formData.buah_mengkal) || 0,
             parseInt(formData.overripe) || 0,
             parseInt(formData.abnormal) || 0,
             parseInt(formData.buah_busuk) || 0,
             parseInt(formData.tangkai_panjang) || 0,
             parseInt(formData.jangkos) || 0,
             formData.keterangan || null,
             'pending',
             userId || '',
             (formData.nomor_panen || '').trim(),
             jjg || 0,
            localPhotoPath,
            localPhotoPath ? photoMimeType || 'image/jpeg' : null,
            parseFloat(formData.jumlah_brondolan_kg) || 0,
            remotePhotoUrl ? `imagekit-url:${remotePhotoUrl}` : null
        ]);
    }

    if (localPhotoPath) {
      photoRetainedRef.current = true;
    }
    
    setSuccessMessage(`${finalBlokIds.length} ${t('input.success.offlineSaved')}`);
    setShowSuccessModal(true);
  };

  const handleSubmit = async () => {
    if (!isIsoDate(formData.tanggal)) {
      Alert.alert(t('common.error'), t('input.error.invalidDate'));
      return;
    }

    if (!formData.divisi_id) {
      Alert.alert(t('common.error'), t('input.error.selectDivision'));
      return;
    }

    if (!formData.blok_id) {
      Alert.alert(t('common.error'), t('input.error.selectBlock'));
      return;
    }

    const selectedBlok = blokList.find(b => b.id === formData.blok_id);
    if (!selectedBlok) {
      Alert.alert(t('common.error'), t('input.error.invalidBlock'));
      return;
    }

    const finalBlokIds = [selectedBlok.id];

    if (!formData.pemanen_id) {
      Alert.alert(t('common.error'), t('input.error.selectHarvester'));
      return;
    }
    if (!formData.rotasi) {
      Alert.alert(t('common.error'), t('input.error.fillRotation'));
      return;
    }
    const jjgCount = parseWholeNumber(formData.hasil_panen_bjd);
    if (jjgCount == null || jjgCount <= 0) {
      Alert.alert(t('common.error'), t('input.error.wholeBunches'));
      return;
    }

    setLoading(true);
    let pendingRemoteUrl: string | null = null;
    console.log('Submitting harvest data...', formData);

    try {
      const userId = profile?.id || user?.id || session?.userId;
      if (!userId) {
        throw new Error(t('input.error.sessionLost'));
      }

      // Check if actually online by attempting to get the DB client
      if (isOffline) {
        console.log('App is in offline mode, saving to local queue...');
        await saveToOfflineQueue(finalBlokIds, userId);
        setLoading(false);
        return;
      }

      // Try Online Submission
      try {
        console.log('Connecting to database...');
        const db = await getDbClient();
        console.log('Database connected');
        let uploadedPhotoUrl: string | null = null;

        try {
          const jjg = jjgCount;
          const bjr = parseInt(formData.bjr) || 0;
          const bjd = jjg * bjr; // Calculate total weight based on JJG * BJR

          const harvestNumber = (formData.nomor_panen || '').trim();
          const brondolanKg = parseFloat(formData.jumlah_brondolan_kg) || 0;
          const rotasi = parseInt(formData.rotasi) || 0;
          const keterangan = formData.keterangan || '';
          // An empty harvest number is not an identity. Only an exact repeat of the
          // same yield counts as a duplicate, so a second real entry is still saved.
          const { rows: existingRows } = await db.query(EXISTING_HARVEST_SQL, existingHarvestParams({
            nomorPanen: harvestNumber,
            tanggal: formData.tanggal || '',
            pemanenId: formData.pemanen_id || '',
            blokId: selectedBlok.id,
            tphId: formData.tph_id || null,
            jumlahJjg: jjg,
            rotasi,
            bjr,
            hasilPanenBjd: bjd,
            jumlahBrondolanKg: brondolanKg,
            keterangan,
          }));

          if (existingRows && existingRows.length > 0) {
            const existing = existingRows[0];
            if ((photoUri || photoBase64) && !existing.foto_url) {
              setUploadingPhoto(true);
              const photo = await uploadPhotoToStorage(db);
              uploadedPhotoUrl = photo.url;
              pendingRemoteUrl = photo.url;
              const attached = await db.query(
                `UPDATE harvest_records
                 SET foto_url = $1
                 WHERE id = $2 AND (foto_url IS NULL OR foto_url = '')
                 RETURNING id`,
                [uploadedPhotoUrl, existing.id]
              );
              setUploadingPhoto(false);
              if (!attached.rows?.length) {
                throw new Error(t('input.error.uploadPhoto'));
              }
              photoRetainedRef.current = true;
              if (isStoredHarvestPhoto(photoUri)) {
                FileSystem.deleteAsync(photoUri as string, { idempotent: true }).catch((deleteError) => {
                  console.warn('Failed to delete local photo after attaching it:', deleteError);
                });
              }
              setSuccessMessage(t('input.success.photoAttached'));
              setShowSuccessModal(true);
              return;
            }

            console.log('Harvest record already exists, skipping insert to avoid duplicate');
            setSuccessMessage(t('input.success.alreadySaved'));
            setShowSuccessModal(true);
            return;
          }

          await db.query('BEGIN');

          const totalRecords = finalBlokIds.length;
          let insertedCount = 0;
          const insertedIds: string[] = [];

          console.log(`Preparing to insert ${totalRecords} records...`);

          for (const blokId of finalBlokIds) {
             const inserted = await db.query(`
               INSERT INTO harvest_records (
                  tanggal, divisi_id, blok_id, pemanen_id, tph_id, rotasi,
                  hasil_panen_bjd, bjr, buah_masak, buah_mentah, buah_mengkal,
                  overripe, abnormal, buah_busuk, tangkai_panjang, jangkos,
                  keterangan, status, created_by, nomor_panen, jumlah_jjg,
                  foto_url, jumlah_brondolan_kg
               ) VALUES (
                  $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21,
                  $22, $23
               )
               RETURNING id
             `, [
               formData.tanggal || '',
               formData.divisi_id || '', 
               blokId || '',
               formData.pemanen_id || '',
               formData.tph_id || null,
               rotasi,
               bjd || 0, 
               bjr || 0,
               parseInt(formData.buah_masak) || 0,
               parseInt(formData.buah_mentah) || 0,
               parseInt(formData.buah_mengkal) || 0,
               parseInt(formData.overripe) || 0,
               parseInt(formData.abnormal) || 0,
               parseInt(formData.buah_busuk) || 0,
               parseInt(formData.tangkai_panjang) || 0,
               parseInt(formData.jangkos) || 0,
               formData.keterangan || null,
               'submitted',
               userId || '',
               harvestNumber,
               jjg || 0, 
               null,
               brondolanKg
             ]);
             if (inserted.rows?.[0]?.id) {
               insertedIds.push(inserted.rows[0].id);
             }
             insertedCount++;
          }
          
          await db.query('COMMIT');
          console.log(`Successfully inserted ${insertedCount} records`);

          if ((photoUri || photoBase64) && insertedIds.length > 0) {
            setUploadingPhoto(true);
            const photo = await uploadPhotoToStorage(db);
            uploadedPhotoUrl = photo.url;
            pendingRemoteUrl = photo.url;
            let savedCount = 0;
            for (const id of insertedIds) {
              const savedPhoto = await db.query(
                `UPDATE harvest_records
                 SET foto_url = $1
                 WHERE id = $2
                   AND (foto_url IS NULL OR foto_url = '')
                 RETURNING id`,
                [uploadedPhotoUrl, id]
              );
              savedCount += savedPhoto.rows?.length || 0;
            }
            setUploadingPhoto(false);
            if (!savedCount) {
              throw new Error(t('input.error.uploadPhoto'));
            }
          }

          photoRetainedRef.current = true;
          if (isStoredHarvestPhoto(photoUri)) {
            FileSystem.deleteAsync(photoUri as string, { idempotent: true }).catch((deleteError) => {
              console.warn('Failed to delete local photo after online save:', deleteError);
            });
          }

          setSuccessMessage(t('input.success.saveSuccess', { count: insertedCount }));
          setShowSuccessModal(true);
        } catch (onlineError: any) {
          // Roll back first: after a failed statement PostgreSQL aborts the
          // transaction, so cleanup queries would fail until rollback.
          try {
            await db.query('ROLLBACK');
          } catch {
            // Transaction may not have started; ignore.
          }
          throw onlineError;
        } finally {
          try {
            await db.end();
          } catch (endError) {
            console.error('Error closing database client:', endError);
          }
        }
      } catch (onlineError: any) {
        console.error('Online saving failed, falling back to offline queue:', onlineError);
        // Automatically switch to offline if online fails
        await saveToOfflineQueue(finalBlokIds, userId, pendingRemoteUrl);
      }

    } catch (error: any) {
      console.error('Error saving harvest (Global Catch):', error);
      Alert.alert(t('common.error'), t('input.error.saveFailed', { error: error.message || 'Unknown error' }));
    } finally {
      setLoading(false);
      setUploadingPhoto(false);
    }
  };

  const updateField = (field: string, value: any) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const forgetStoredPhoto = (path: string | null) => {
    if (!isStoredHarvestPhoto(path) || !path) return;
    FileSystem.deleteAsync(path, { idempotent: true }).catch((error) => {
      console.warn('Failed to delete replaced harvest photo:', error);
    });
  };

  const releaseUnsavedPhoto = () => {
    if (photoRetainedRef.current) return;
    forgetStoredPhoto(photoUriRef.current);
    photoUriRef.current = null;
  };

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', () => {
      if (photoRetainedRef.current) return;
      const path = photoUriRef.current;
      if (!isStoredHarvestPhoto(path) || !path) return;
      FileSystem.deleteAsync(path, { idempotent: true }).catch((error) => {
        console.warn('Failed to delete unsaved harvest photo:', error);
      });
      photoUriRef.current = null;
    });
    return unsubscribe;
  }, [navigation]);

  const acceptPickedAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    try {
      const stored = await persistPickedPhoto(asset);
      const previous = photoUri;
      photoRetainedRef.current = false;
      photoUriRef.current = stored.path;
      setPhotoUri(stored.path);
      setPhotoBase64(stored.persisted ? null : asset.base64 || null);
      setPhotoMimeType(stored.mimeType);
      if (previous && previous !== stored.path) {
        forgetStoredPhoto(previous);
      }
    } catch (error) {
      console.error('Error persisting picked photo:', error);
      Alert.alert(t('input.error.title'), t('input.error.photoSaveFailed'));
    }
  };

  const handlePickImage = () => {
    Alert.alert(t('input.label.pickSource'), undefined, [
      { text: t('input.button.camera'), onPress: () => { void handleTakeImage(); } },
      { text: t('input.button.gallery'), onPress: () => { void handleLaunchLibrary(); } },
      { text: t('input.button.cancel'), style: 'cancel' },
    ]);
  };

  const handleLaunchLibrary = async () => {
    try {
      // Android 13+ opens the system photo picker, which works without storage
      // permission. Blocking on a denied READ_MEDIA grant made gallery fail on
      // devices that would otherwise pick a photo successfully.
      const androidApi = typeof Platform.Version === 'number' ? Platform.Version : 0;
      const usesSystemPicker = Platform.OS === 'android' && androidApi >= 33;
      if (!usesSystemPicker) {
        const permissionResult = await ImagePicker.requestMediaLibraryPermissionsAsync();
        const limited = (permissionResult as { accessPrivileges?: string }).accessPrivileges === 'limited';
        if (!permissionResult.granted && !limited) {
          Alert.alert(t('input.error.title'), t('input.error.galleryPermissionRequired'), [
            { text: t('input.button.cancel'), style: 'cancel' },
            { text: t('input.button.camera'), onPress: () => { void handleTakeImage(); } },
          ]);
          return;
        }
      }

      const result = await launchPickerResilient(ImagePicker.launchImageLibraryAsync);
      if (!result.canceled && result.assets[0]) {
        await acceptPickedAsset(result.assets[0]);
      }
    } catch (error) {
      console.error('Error picking image:', error);
      if (isPermissionError(error)) {
        Alert.alert(t('input.error.title'), t('input.error.galleryPermissionRequired'));
        return;
      }
      Alert.alert(t('input.error.title'), t('input.error.pickImage'), [
        { text: t('input.button.cancel'), style: 'cancel' },
        { text: t('input.button.camera'), onPress: () => { void handleTakeImage(); } },
      ]);
    }
  };

  const handleTakeImage = async () => {
    try {
      const permissionResult = await ImagePicker.requestCameraPermissionsAsync();
      if (permissionResult.granted === false) {
        Alert.alert(t('input.error.title'), t('input.error.cameraPermissionRequired'), [
          { text: t('input.button.cancel'), style: 'cancel' },
          { text: t('input.button.gallery'), onPress: () => { void handleLaunchLibrary(); } },
        ]);
        return;
      }

      const result = await launchPickerResilient(ImagePicker.launchCameraAsync);
      if (!result.canceled && result.assets[0]) {
        await acceptPickedAsset(result.assets[0]);
      }
    } catch (error) {
      console.error('Error taking photo:', error);
      if (isPermissionError(error)) {
        Alert.alert(t('input.error.title'), t('input.error.cameraPermissionRequired'), [
          { text: t('input.button.cancel'), style: 'cancel' },
          { text: t('input.button.gallery'), onPress: () => { void handleLaunchLibrary(); } },
        ]);
        return;
      }
      const message = isCameraAppMissing(error)
        ? t('input.error.cameraUnavailable')
        : t('input.error.takeImage');
      Alert.alert(t('input.error.title'), message, [
        { text: t('input.button.cancel'), style: 'cancel' },
        { text: t('input.button.gallery'), onPress: () => { void handleLaunchLibrary(); } },
      ]);
    }
  };

  const handleBack = () => {
    releaseUnsavedPhoto();
    photoRetainedRef.current = true;
    if (navigation.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/mandor');
    }
  };

  const handleRemovePhoto = () => {
    photoRetainedRef.current = false;
    forgetStoredPhoto(photoUri);
    photoUriRef.current = null;
    setPhotoUri(null);
    setPhotoBase64(null);
    setPhotoMimeType(null);
  };

  const uploadPhotoToStorage = async (db: { query: (text: string, params?: unknown[]) => Promise<any> }): Promise<{ id: string; url: string }> => {
    if (!photoUri && !photoBase64) {
      throw new Error(t('input.error.photoBase64Missing'));
    }

    const photo = await uploadHarvestPhoto({
      db,
      uri: photoUri,
      base64: photoBase64,
      mimeType: photoMimeType,
    });
    return { id: photo.fileId, url: photo.url };
  };

  const handleModalClose = () => {
    releaseUnsavedPhoto();
    setShowSuccessModal(false);
    if (navigation.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/mandor');
    }
  };

  const handleModalNext = () => {
    releaseUnsavedPhoto();
    photoRetainedRef.current = false;
    setShowSuccessModal(false);
    setFormData(prev => ({
      ...prev,
      blok_id: '',
      tahun_tanam: '',
      tph_id: '',
      pemanen_id: '',
      nomor_panen: '',
      hasil_panen_bjd: '',
      bjr: '',
      jumlah_brondolan_kg: '',
      buah_masak: '',
      buah_mentah: '',
      buah_mengkal: '',
      overripe: '',
      abnormal: '',
      buah_busuk: '',
      tangkai_panjang: '',
      jangkos: '',
      keterangan: '',
    }));
    setPhotoUri(null);
    setPhotoBase64(null);
    setPhotoMimeType(null);
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    }, 100);
  };

  const jjgPreview = parseWholeNumber(formData.hasil_panen_bjd);
  const bjrPreview = parseInt(formData.bjr, 10) || 0;
  const bjdPreview = jjgPreview == null ? null : jjgPreview * bjrPreview;
  const blockItems = [...blokList]
    .sort((a, b) => a.name.localeCompare(b.name, 'id'))
    .map((blok) => ({
      label: blok.tahun_tanam ? `${blok.name} · ${blok.tahun_tanam}` : blok.name,
      value: blok.id,
    }));
  const tphItems = tphList
    .filter((tph) => tph.blok_id === formData.blok_id)
    .sort((a, b) => a.nomor_tph.localeCompare(b.nomor_tph, 'id', { numeric: true }))
    .map((tph) => ({
      label: tph.nomor_tph,
      value: tph.id,
    }));

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <TouchableOpacity onPress={handleBack} style={styles.backButton}>
            <ChevronLeft size={24} color="#fff" />
          </TouchableOpacity>
          <Image
            source={require('@/assets/images/lg-aep-cmyk-300dpi.jpg')}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text style={styles.headerTitle}>{t('input.title')}</Text>
        </View>
        <View style={styles.headerRight}>
          <TouchableOpacity 
            style={styles.syncHeaderButton} 
            onPress={() => router.push('/sync-manager')}
          >
            {isOffline ? (
              <WifiOff size={20} color="#ffb74d" />
            ) : (
              <Text style={styles.syncHeaderButtonText}>Sync</Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView ref={scrollViewRef} style={styles.content} keyboardShouldPersistTaps="handled">
        {isFetchingData && (
          <View style={styles.loadingBanner}>
            <ActivityIndicator size="small" color="#2d5016" />
            <Text style={styles.loadingText}>{t('input.loading.data')}</Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.general')}</Text>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              {t('input.label.date')} <Text style={styles.required}>*</Text>
            </Text>
            <View style={styles.dateRow}>
              <TextInput
                style={[styles.input, styles.dateInput]}
                value={formData.tanggal}
                onChangeText={(value) => updateField('tanggal', value)}
                placeholder="YYYY-MM-DD"
                autoCapitalize="none"
                autoCorrect={false}
              />
              <TouchableOpacity
                style={styles.todayButton}
                onPress={() => updateField('tanggal', toLocalIsoDate())}
              >
                <Text style={styles.todayButtonText}>{t('input.button.today')}</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.fieldHint}>{t('input.hint.date')}</Text>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('input.label.krani')}</Text>
            <View style={styles.readOnlyField}>
              <Text style={styles.readOnlyText}>{profile?.full_name || '-'}</Text>
            </View>
          </View>

          <Dropdown
            label={t('input.label.division')}
            placeholder={t('input.placeholder.selectDivision')}
            value={formData.divisi_id}
            items={divisiList.map((divisi) => ({
              label: divisi.name,
              value: divisi.id,
            }))}
            onSelect={(value) => {
              setGangList([]);
              setBlokList([]);
              setPemanenList([]);
              setTphList([]);
              setFormData((prev) => ({
                ...prev,
                divisi_id: value,
                gang_id: '',
                blok_id: '',
                tahun_tanam: '',
                pemanen_id: '',
                tph_id: '',
              }));
              activeDivisiRef.current = value;
              loadDivisiData(value, { forceOffline: isOffline });
            }}
            required
            searchable={divisiList.length > 5}
          />
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.locationAndBlock')}</Text>

          <Dropdown
            label={t('input.label.gang')}
            placeholder={t('input.placeholder.selectGang')}
            value={formData.gang_id}
            items={gangList.map((gang) => ({
              label: gang.name,
              value: gang.id,
            }))}
            onSelect={(value) => {
              setFormData((prev) => {
                const current = pemanenList.find((pemanen) => pemanen.id === prev.pemanen_id);
                const stillValid = !!current && current.gang_id === value;
                return {
                  ...prev,
                  gang_id: value,
                  pemanen_id: stillValid ? prev.pemanen_id : '',
                };
              });
            }}
            disabled={!formData.divisi_id}
            emptyText={t('input.empty.selectDivision')}
            searchable={gangList.length > 5}
          />

          <Dropdown
            label={t('input.label.block')}
            placeholder={t('input.placeholder.selectBlock')}
            value={formData.blok_id}
            items={blockItems}
            onSelect={(value) => {
              const selected = blokList.find((blok) => blok.id === value);
              setFormData((prev) => {
                const tphStillValid = tphList.some(
                  (tph) => tph.id === prev.tph_id && tph.blok_id === value
                );
                return {
                  ...prev,
                  blok_id: value,
                  tahun_tanam: selected?.tahun_tanam ? String(selected.tahun_tanam) : '',
                  tph_id: tphStillValid ? prev.tph_id : '',
                };
              });
            }}
            required
            searchable
            disabled={!formData.divisi_id}
            emptyText={t('input.empty.selectDivision')}
          />

          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('input.label.plantingYear')}</Text>
            <View style={styles.readOnlyField}>
              <Text style={formData.tahun_tanam ? styles.readOnlyText : styles.readOnlyPlaceholder}>
                {formData.tahun_tanam || '-'}
              </Text>
            </View>
            <Text style={styles.fieldHint}>{t('input.hint.plantingYear')}</Text>
          </View>

          <Dropdown
            label={t('input.label.tph')}
            placeholder={t('input.placeholder.selectTPH')}
            value={formData.tph_id}
            items={tphItems}
            onSelect={(value) => updateField('tph_id', value)}
            disabled={!formData.blok_id}
            emptyText={formData.blok_id ? t('dropdown.noData') : t('input.empty.selectBlock')}
            searchable={tphItems.length > 5}
          />

          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('input.label.harvestNum')}</Text>
            <TextInput
              style={styles.input}
              value={formData.nomor_panen}
              onChangeText={(value) => updateField('nomor_panen', value)}
              placeholder={t('input.placeholder.enterHarvestNum')}
              keyboardType="number-pad"
            />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.harvestDetail')}</Text>

          <Dropdown
            label={t('input.label.harvesterName')}
            placeholder={t('input.placeholder.selectHarvester')}
            value={formData.pemanen_id}
            items={pemanenList
              .filter(p => !formData.gang_id || p.gang_id === formData.gang_id)
              .map((pemanen) => ({
                label: `${pemanen.operator_code} - ${pemanen.name}`,
                value: pemanen.id,
              }))}
            onSelect={(value) => updateField('pemanen_id', value)}
            required
            searchable
            disabled={!formData.divisi_id}
            emptyText={t('input.empty.selectDivision')}
          />

          <View style={styles.inputGroup}>
            <Text style={styles.label}>
              {t('input.label.rotation')} <Text style={styles.required}>*</Text>
            </Text>
            <TextInput
              style={styles.input}
              value={formData.rotasi}
              onChangeText={(value) => updateField('rotasi', value)}
              placeholder={t('input.placeholder.enterRotation')}
              keyboardType="number-pad"
            />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.yield')}</Text>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>
                {t('input.label.yieldJjg')} <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                value={formData.hasil_panen_bjd}
                onChangeText={(value) => updateField('hasil_panen_bjd', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.bjr')}</Text>
              <TextInput
                style={styles.input}
                value={formData.bjr}
                onChangeText={(value) => updateField('bjr', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>
          </View>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.looseFruit')}</Text>
              <TextInput
                style={styles.input}
                value={formData.jumlah_brondolan_kg}
                onChangeText={(value) => updateField('jumlah_brondolan_kg', value)}
                placeholder="0"
                keyboardType="decimal-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.yieldBjd')}</Text>
              <View style={styles.readOnlyField}>
                <Text style={styles.readOnlyText}>{bjdPreview == null ? '-' : String(bjdPreview)}</Text>
              </View>
            </View>
          </View>
          <Text style={styles.fieldHint}>{t('input.hint.bjd')}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.fruitCriteria')}</Text>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.ripe')}</Text>
              <TextInput
                style={styles.input}
                value={formData.buah_masak}
                onChangeText={(value) => updateField('buah_masak', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.unripe')}</Text>
              <TextInput
                style={styles.input}
                value={formData.buah_mentah}
                onChangeText={(value) => updateField('buah_mentah', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>
          </View>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.halfRipe')}</Text>
              <TextInput
                style={styles.input}
                value={formData.buah_mengkal}
                onChangeText={(value) => updateField('buah_mengkal', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.overripe')}</Text>
              <TextInput
                style={styles.input}
                value={formData.overripe}
                onChangeText={(value) => updateField('overripe', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>
          </View>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.abnormal')}</Text>
              <TextInput
                style={styles.input}
                value={formData.abnormal}
                onChangeText={(value) => updateField('abnormal', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.rotten')}</Text>
              <TextInput
                style={styles.input}
                value={formData.buah_busuk}
                onChangeText={(value) => updateField('buah_busuk', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>
          </View>

          <View style={styles.row}>
            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.longStalk')}</Text>
              <TextInput
                style={styles.input}
                value={formData.tangkai_panjang}
                onChangeText={(value) => updateField('tangkai_panjang', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>

            <View style={[styles.inputGroup, styles.halfWidth]}>
              <Text style={styles.label}>{t('input.label.emptyBunch')}</Text>
              <TextInput
                style={styles.input}
                value={formData.jangkos}
                onChangeText={(value) => updateField('jangkos', value)}
                placeholder="0"
                keyboardType="number-pad"
              />
            </View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.harvestPhoto')}</Text>

          {photoUri ? (
            <View>
              <View>
                <Image source={{ uri: photoUri }} style={styles.photoPreview} />
                <View style={styles.previewTimestampContainer}>
                  <Image 
                    source={require('@/assets/images/lg-aep-cmyk-300dpi.jpg')} 
                    style={styles.timestampLogo} 
                    resizeMode="contain" 
                  />
                  <View>
                    <Text style={styles.previewTimestampText}>
                      {divisiList.find(d => d.id === formData.divisi_id)?.estate_name || 'Unknown Estate'}
                    </Text>
                    <Text style={styles.previewTimestampText}>
                      {t('input.label.division')}: {divisiList.find(d => d.id === formData.divisi_id)?.name || '-'}
                    </Text>
                    <Text style={styles.previewTimestampText}>
                      {getFormattedDate(formData.tanggal)}
                    </Text>
                    <Text style={styles.previewTimestampText}>
                      {t('input.label.tph')}: {tphList.find((tph) => tph.id === formData.tph_id)?.nomor_tph || '-'}
                    </Text>
                  </View>
                </View>
              </View>
              <TouchableOpacity style={styles.removePhotoButton} onPress={handleRemovePhoto}>
                <X size={20} color="#fff" />
                <Text style={styles.removePhotoText}>{t('input.button.removePhoto')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.photoButtonsContainer}>
              <TouchableOpacity style={styles.cameraButton} onPress={handlePickImage}>
                <ImageIcon size={24} color="#2d5016" />
                <Text style={styles.cameraButtonText}>{t('input.button.uploadPhoto')}</Text>
              </TouchableOpacity>
            </View>
          )}

          <Text style={styles.photoHint}>{t('input.hint.photo')}</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{t('input.section.notes')}</Text>

          <View style={styles.inputGroup}>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={formData.keterangan}
              onChangeText={(value) => updateField('keterangan', value)}
              placeholder={t('input.placeholder.addNotes')}
              multiline
              numberOfLines={3}
            />
          </View>
        </View>

        <View style={{ height: 16 }} />
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.submitButton, loading && styles.submitButtonDisabled]}
          onPress={handleSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Save size={20} color="#fff" />
              <Text style={styles.submitButtonText}>{t('input.button.save')}</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      {(loading || uploadingPhoto) && (
        <View style={styles.loadingOverlay}>
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#2d5016" />
            <Text style={styles.loadingText}>
              {uploadingPhoto ? t('input.loading.uploadingPhoto') : t('input.loading.saving')}
            </Text>
          </View>
        </View>
      )}

      <Modal
        visible={showSuccessModal}
        transparent={true}
        animationType="fade"
        onRequestClose={handleModalClose}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalIconContainer}>
              <Check size={32} color="#fff" />
            </View>
            <Text style={styles.modalTitle}>{t('input.success.title')}</Text>
            <Text style={styles.modalMessage}>{successMessage}</Text>
            
            <View style={styles.modalButtons}>
              <TouchableOpacity 
                style={[styles.modalButton, styles.modalButtonSecondary]} 
                onPress={handleModalClose}
              >
                <Text style={styles.modalButtonSecondaryText}>{t('input.button.backToMenu')}</Text>
              </TouchableOpacity>
              
              <TouchableOpacity 
                style={[styles.modalButton, styles.modalButtonPrimary]} 
                onPress={handleModalNext}
              >
                <Text style={styles.modalButtonPrimaryText}>{t('input.button.continueInput')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  header: {
    backgroundColor: '#2d5016',
    paddingTop: 48,
    paddingBottom: 16,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  headerRight: {
    padding: 8,
  },
  syncHeaderButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  syncHeaderButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  backButton: {
    marginRight: 12,
  },
  logo: {
    width: 40,
    height: 40,
    marginRight: 12,
    borderRadius: 4,
    backgroundColor: '#fff',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#fff',
  },
  content: {
    flex: 1,
  },
  section: {
    backgroundColor: '#fff',
    padding: 16,
    marginTop: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#333',
    marginBottom: 16,
  },
  helperText: {
    fontSize: 12,
    color: '#666',
    backgroundColor: '#fff9c4',
    padding: 8,
    borderRadius: 4,
    marginBottom: 16,
    lineHeight: 18,
  },
  inputGroup: {
    marginBottom: 16,
  },
  label: {
    fontSize: 14,
    fontWeight: '500',
    color: '#333',
    marginBottom: 8,
  },
  required: {
    color: '#e53935',
  },
  input: {
    backgroundColor: '#f5f5f5',
    borderRadius: 8,
    padding: 12,
    fontSize: 14,
    color: '#333',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  textArea: {
    height: 80,
    textAlignVertical: 'top',
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  halfWidth: {
    flex: 1,
  },
  fullWidth: {
    flex: 1,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateInput: {
    flex: 1,
  },
  todayButton: {
    backgroundColor: '#e8f5e9',
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayButtonText: {
    color: '#2d5016',
    fontSize: 14,
    fontWeight: '600',
  },
  readOnlyField: {
    backgroundColor: '#f0f0f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 48,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  readOnlyText: {
    fontSize: 14,
    color: '#333',
  },
  readOnlyPlaceholder: {
    fontSize: 14,
    color: '#999',
  },
  fieldHint: {
    fontSize: 12,
    color: '#666',
    marginTop: 6,
    lineHeight: 18,
  },
  footer: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#e0e0e0',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
  },
  submitButton: {
    backgroundColor: '#2d5016',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderRadius: 12,
    gap: 8,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
  },
  photoButtonsContainer: {
    flexDirection: 'row',
    gap: 12,
  },
  flex1: {
    flex: 1,
  },
  cameraButton: {
    backgroundColor: '#f5f5f5',
    borderWidth: 2,
    borderColor: '#2d5016',
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 32,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  cameraButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#2d5016',
  },
  photoPreview: {
    width: '100%',
    height: 200,
    borderRadius: 12,
    backgroundColor: '#f0f0f0',
    marginBottom: 12,
  },
  previewTimestampContainer: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 8,
    borderRadius: 8,
    alignItems: 'center',
    flexDirection: 'row',
    zIndex: 10,
  },
  timestampContainer: {
    position: 'absolute',
    bottom: 120,
    left: 16,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 12,
    borderRadius: 8,
    alignItems: 'center',
    flexDirection: 'row',
  },
  timestampText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 2,
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },
  timestampLogo: {
    width: 40,
    height: 40,
    marginRight: 12,
    borderRadius: 4,
    backgroundColor: '#fff',
  },
  previewTimestampText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 2,
  },
  removePhotoButton: {
    backgroundColor: '#e53935',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 12,
    borderRadius: 8,
    gap: 8,
  },
  removePhotoText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  photoHint: {
    fontSize: 12,
    color: '#999',
    marginTop: 8,
    textAlign: 'center',
  },
  cameraContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000',
    zIndex: 1000,
  },
  camera: {
    flex: 1,
  },
  cameraOverlay: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  cameraCloseButton: {
    position: 'absolute',
    top: 48,
    right: 16,
    backgroundColor: 'rgba(0,0,0,0.5)',
    padding: 12,
    borderRadius: 50,
  },
  cameraActions: {
    position: 'absolute',
    bottom: 32,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  captureButton: {
    backgroundColor: '#2d5016',
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: '#fff',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2000,
  },
  loadingBox: {
    backgroundColor: '#fff',
    padding: 24,
    borderRadius: 12,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#333',
    fontWeight: '500',
  },
  loadingBanner: {
    backgroundColor: '#e8f5e9',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    margin: 16,
    marginBottom: 0,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#c8e6c9',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 24,
    width: '100%',
    maxWidth: 400,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
  },
  modalIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#2d5016',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#333',
    marginBottom: 8,
  },
  modalMessage: {
    fontSize: 16,
    color: '#666',
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 24,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  modalButton: {
    flex: 1,
    padding: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalButtonPrimary: {
    backgroundColor: '#2d5016',
  },
  modalButtonSecondary: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  modalButtonPrimaryText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  modalButtonSecondaryText: {
    color: '#666',
    fontSize: 15,
    fontWeight: '600',
  },
});
