export type HarvestMatch = {
  nomorPanen: string;
  tanggal: string;
  pemanenId: string;
  blokId: string;
  tphId: string | null;
  jumlahJjg: number;
  rotasi: number;
  bjr: number;
  hasilPanenBjd: number;
  jumlahBrondolanKg: number;
  keterangan: string;
};

export const EXISTING_HARVEST_SQL = `
  SELECT id, foto_url FROM harvest_records
  WHERE nomor_panen = $1
    AND tanggal = $2
    AND pemanen_id = $3
    AND blok_id = $4
    AND (tph_id = $5 OR (tph_id IS NULL AND $5 IS NULL))
    AND (
      $1 <> ''
      OR (
        jumlah_jjg = $6::int
        AND rotasi = $7::int
        AND COALESCE(bjr, 0) = $8::int
        AND COALESCE(hasil_panen_bjd, 0) = $9::numeric
        AND COALESCE(jumlah_brondolan_kg, 0) = $10::numeric
        AND COALESCE(keterangan, '') = $11
      )
    )
  LIMIT 1
`;

export const existingHarvestParams = (match: HarvestMatch) => [
  match.nomorPanen,
  match.tanggal,
  match.pemanenId,
  match.blokId,
  match.tphId,
  match.jumlahJjg,
  match.rotasi,
  match.bjr,
  match.hasilPanenBjd,
  match.jumlahBrondolanKg,
  match.keterangan,
];
