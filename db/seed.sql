-- Seed data: 99 FIELD, departments, and the 24 sample Production work programs from Sample_template.xlsx (2026).
-- Users are created separately (passwords are not stored in the repository).
insert into fields (name) values ('99 FIELD') on conflict (name) do nothing;
insert into departments (name, color, sort) values
  ('Production', '#1D5FA8', 1), ('Maintenance', '#2B9C8E', 2), ('Engineering', '#7A5AC2', 3), ('SCM', '#E0892B', 4), ('HSSE', '#D4A72C', 5)
on conflict (name) do nothing;
insert into work_programs (field_id, department_id, year, type, name, rkap, prognosis)
select f.id, d.id, 2026, 'OPEX', v.name, v.rkap, v.prognosis
from (values
  ('Pembelian Peralatan Kerja Produksi', 15254.90, 13878.71),
  ('Kalibrasi Instrument Custody', 17987.96, 44117.65),
  ('Tera Ulang Tangki', 2159.10, 0.00),
  ('Pembelian Chemical PPD', 33210.45, 30214.44),
  ('Jasa Penyediaan Chemical Deoiler & Demulsifier C/W Engineer dan Peralatan', 134193.73, 122087.71),
  ('Perbaikan Tangga dan Walkway Instalasi produksi', 16900.56, 15375.91),
  ('Perbaikan Fasilitas Produksi SP SPU PPP', 13621.36, 430000.00),
  ('Modifikasi Line SP/SPU/PPP (MOC)', 25273.07, 130946.29),
  ('Perbaikan cellar grating dan pagar sumur', 12303.22, 11193.31),
  ('Perbaikan Fasilitas Sumur Reaktivasi', 45295.53, 41209.28),
  ('Biaya Perjalanan Dinas PO', 57240.44, 52076.61),
  ('Jasa Housekeeping Fasilitas Produksi', 58159.85, 76318.24),
  ('Perbaikan dan Cleaning Tangki Tes dan Storage', 7768.34, 235294.12),
  ('Biaya Event Meeting  PO', 3935.86, 3580.79),
  ('Sharing Cost FSA Gas', 766423.96, 679991.00),
  ('Sharing Cost FSA Crude PEP-PHSS', 528260.58, 312572.00),
  ('Sharing Cost JOA Crude PEP-PHKT', 3073839.99, 2081689.00),
  ('Sharing Cost Sumur JOA Borderless', 2817619.20, 2081209.00),
  ('Sewa Vacuum Truck untuk Operasional Produksi', 209597.10, 224281.76),
  ('Sewa Angkutan Crude Oil dari Samboja ke Sangasanga/MCP PHSS', 697391.22, 624729.71),
  ('Perlengkapan Analisa Minyak dan Gas', 14867.61, 13526.36),
  ('Sewa Mini Gas Compressor', 525898.47, 447361.18),
  ('Sewa Sepeda Motor Operator SP', 18292.59, 16642.36),
  ('Modifikasi dan Cleaning Tangki FWKO SPUB SMHK', 176208.01, 135605.87)
) as v(name, rkap, prognosis)
cross join (select id from fields where name = '99 FIELD') f
cross join (select id from departments where name = 'Production') d
on conflict (field_id, department_id, year, name) do nothing;
