export interface BarangayItem {
  name: string;
  classification: 'Urban' | 'Rural';
  approxLat: number;
  approxLng: number;
}

// Complete official 70 barangays of Maasin City, Southern Leyte (10 Urban + 60 Rural)
// Approximate reference coordinates centered around Maasin City (10.1326 N, 124.8446 E)
export const MAASIN_BARANGAYS: BarangayItem[] = [
  // 10 Urban Barangays
  { name: 'Abgao (Poblacion)', classification: 'Urban', approxLat: 10.1324, approxLng: 124.8448 },
  { name: 'Asuncion', classification: 'Urban', approxLat: 10.1378, approxLng: 124.8555 },
  { name: 'Canturing', classification: 'Urban', approxLat: 10.1288, approxLng: 124.8342 },
  { name: 'Combado', classification: 'Urban', approxLat: 10.1338, approxLng: 124.8405 },
  { name: 'Ibarra', classification: 'Urban', approxLat: 10.1215, approxLng: 124.8722 },
  { name: 'Isagani', classification: 'Urban', approxLat: 10.1268, approxLng: 124.8256 },
  { name: 'Mambajao (Poblacion)', classification: 'Urban', approxLat: 10.1305, approxLng: 124.8482 },
  { name: 'Mantahan (Poblacion)', classification: 'Urban', approxLat: 10.1342, approxLng: 124.8511 },
  { name: 'Tagnipa (Poblacion)', classification: 'Urban', approxLat: 10.1312, approxLng: 124.8421 },
  { name: 'Tunga-tunga (Poblacion)', classification: 'Urban', approxLat: 10.1331, approxLng: 124.8465 },

  // 60 Rural Barangays
  { name: 'Acasia', classification: 'Rural', approxLat: 10.1725, approxLng: 124.8390 },
  { name: 'Bactul I', classification: 'Rural', approxLat: 10.1490, approxLng: 124.8240 },
  { name: 'Bactul II', classification: 'Rural', approxLat: 10.1535, approxLng: 124.8215 },
  { name: 'Badiang', classification: 'Rural', approxLat: 10.1292, approxLng: 124.8618 },
  { name: 'Bagtican', classification: 'Rural', approxLat: 10.1810, approxLng: 124.8540 },
  { name: 'Basak', classification: 'Rural', approxLat: 10.1650, approxLng: 124.8680 },
  { name: 'Bato I', classification: 'Rural', approxLat: 10.1415, approxLng: 124.8120 },
  { name: 'Bato II', classification: 'Rural', approxLat: 10.1460, approxLng: 124.8085 },
  { name: 'Batuan', classification: 'Rural', approxLat: 10.1590, approxLng: 124.8410 },
  { name: 'Baugo', classification: 'Rural', approxLat: 10.1245, approxLng: 124.8920 },
  { name: 'Bilibol', classification: 'Rural', approxLat: 10.1450, approxLng: 124.8880 },
  { name: 'Bogo', classification: 'Rural', approxLat: 10.1422, approxLng: 124.8350 },
  { name: 'Cabadiangan', classification: 'Rural', approxLat: 10.1520, approxLng: 124.8520 },
  { name: 'Cabulihan', classification: 'Rural', approxLat: 10.1630, approxLng: 124.8260 },
  { name: 'Cagnituan', classification: 'Rural', approxLat: 10.1790, approxLng: 124.8720 },
  { name: 'Cambooc', classification: 'Rural', approxLat: 10.1680, approxLng: 124.8140 },
  { name: 'Cansirong', classification: 'Rural', approxLat: 10.1555, approxLng: 124.8640 },
  { name: 'Canyuom (Canjoum)', classification: 'Rural', approxLat: 10.1365, approxLng: 124.8950 },
  { name: 'Dongon', classification: 'Rural', approxLat: 10.1302, approxLng: 124.8690 },
  { name: 'Gawisan', classification: 'Rural', approxLat: 10.1865, approxLng: 124.8450 },
  { name: 'Guadalupe', classification: 'Rural', approxLat: 10.1380, approxLng: 124.8780 },
  { name: 'Hanginan', classification: 'Rural', approxLat: 10.1740, approxLng: 124.8820 },
  { name: 'Hantag', classification: 'Rural', approxLat: 10.1610, approxLng: 124.8780 },
  { name: 'Hinapu Daku', classification: 'Rural', approxLat: 10.1890, approxLng: 124.8280 },
  { name: 'Hinapu Gamay', classification: 'Rural', approxLat: 10.1820, approxLng: 124.8220 },
  { name: 'Laboon', classification: 'Rural', approxLat: 10.1230, approxLng: 124.8210 },
  { name: 'Lanao', classification: 'Rural', approxLat: 10.1570, approxLng: 124.8180 },
  { name: 'Libertad', classification: 'Rural', approxLat: 10.1480, approxLng: 124.8390 },
  { name: 'Lib-og', classification: 'Rural', approxLat: 10.1505, approxLng: 124.8730 },
  { name: 'Libhu', classification: 'Rural', approxLat: 10.1430, approxLng: 124.8605 },
  { name: 'Lonoy', classification: 'Rural', approxLat: 10.1940, approxLng: 124.8590 },
  { name: 'Lunas', classification: 'Rural', approxLat: 10.1695, approxLng: 124.8590 },
  { name: 'Mahayahay', classification: 'Rural', approxLat: 10.1585, approxLng: 124.8310 },
  { name: 'Malapoc Norte', classification: 'Rural', approxLat: 10.1355, approxLng: 124.8190 },
  { name: 'Malapoc Sur', classification: 'Rural', approxLat: 10.1310, approxLng: 124.8165 },
  { name: 'Manhilo', classification: 'Rural', approxLat: 10.1290, approxLng: 124.8555 },
  { name: 'Maria Clara', classification: 'Rural', approxLat: 10.1398, approxLng: 124.8470 },
  { name: 'Matin-ao', classification: 'Rural', approxLat: 10.1540, approxLng: 124.8325 },
  { name: 'Nasaug', classification: 'Rural', approxLat: 10.1465, approxLng: 124.8465 },
  { name: 'Nati', classification: 'Rural', approxLat: 10.1760, approxLng: 124.8650 },
  { name: 'Nonok Norte', classification: 'Rural', approxLat: 10.1220, approxLng: 124.8830 },
  { name: 'Nonok Sur', classification: 'Rural', approxLat: 10.1180, approxLng: 124.8810 },
  { name: 'Panan-awan', classification: 'Rural', approxLat: 10.1255, approxLng: 124.8615 },
  { name: 'Pansaan', classification: 'Rural', approxLat: 10.1665, approxLng: 124.8330 },
  { name: 'Pasay', classification: 'Rural', approxLat: 10.1320, approxLng: 124.8750 },
  { name: 'Pinascohan', classification: 'Rural', approxLat: 10.1910, approxLng: 124.8410 },
  { name: 'Rizal', classification: 'Rural', approxLat: 10.1410, approxLng: 124.8280 },
  { name: 'San Agustin', classification: 'Rural', approxLat: 10.1485, approxLng: 124.8810 },
  { name: 'San Isidro', classification: 'Rural', approxLat: 10.1620, approxLng: 124.8520 },
  { name: 'San Jose', classification: 'Rural', approxLat: 10.1260, approxLng: 124.8870 },
  { name: 'San Rafael', classification: 'Rural', approxLat: 10.1360, approxLng: 124.8310 },
  { name: 'Santa Cruz', classification: 'Rural', approxLat: 10.1445, approxLng: 124.8540 },
  { name: 'Santa Rosa', classification: 'Rural', approxLat: 10.1510, approxLng: 124.8125 },
  { name: 'Santo Niño', classification: 'Rural', approxLat: 10.1390, approxLng: 124.8635 },
  { name: 'Santo Rosario', classification: 'Rural', approxLat: 10.1205, approxLng: 124.8645 },
  { name: 'Soro-soro', classification: 'Rural', approxLat: 10.1245, approxLng: 124.8390 },
  { name: 'Tam-is', classification: 'Rural', approxLat: 10.1755, approxLng: 124.8295 },
  { name: 'Tawid', classification: 'Rural', approxLat: 10.1560, approxLng: 124.8460 },
  { name: 'Tigbawan', classification: 'Rural', approxLat: 10.1440, approxLng: 124.8195 },
  { name: 'Tomoy-tomoy', classification: 'Rural', approxLat: 10.1675, approxLng: 124.8475 },
];

export const FIELD_ACTIVITY_TYPES: string[] = [
  'Technical',
  'Extension',
];

export const CITY_AGRICULTURIST_OFFICE = 'Office of the City Agriculturist';
export const UNASSIGNED_OFFICE = 'Pending Office Assignment';

// Official Offices, Programs & Support Sections under the Office of the City Agriculturist
export const OCA_OFFICES: string[] = [
  'Administrative & Planning Division',
  'Rice Program',
  'High Value Crops',
  'Livestock and Poultry',
  'Corn & Cassava',
  'Abaca and Coconut',
  'Farm Mechanization',
  'Agricultural Production',
  'Agricultural and Biosystem Engineering',
  'Agribusiness, Marketing and Livelihood',
  'Institutional Development',
  'Fisheries',
  'Environment',
  'Philippine Crop Insurance Corporation (PCIC)',
  'Organic Farming',
  CITY_AGRICULTURIST_OFFICE,
];

export const MAASIN_DEPARTMENTS: string[] = OCA_OFFICES;

export function isAssignedOffice(department?: string | null): boolean {
  const trimmed = (department || '').trim();
  return trimmed.length >= 2 && trimmed !== UNASSIGNED_OFFICE;
}

export function resolveWorkerOffice(department?: string | null): string {
  const trimmed = (department || '').trim();
  return trimmed.length >= 2 ? trimmed : UNASSIGNED_OFFICE;
}

export const MAASIN_CENTER = {
  lat: 10.1326,
  lng: 124.8446,
};
