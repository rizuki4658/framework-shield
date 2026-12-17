# Kompatibilitas Node.js

Framework Shield memisahkan tiga lapisan kompatibilitas. Jangan mencampurnya.

## 1. Runtime development Framework Shield

Dipakai untuk mengembangkan, membangun, dan menguji repository ini.

| Komponen | Versi |
| --- | --- |
| Node.js | `^22.22.3 \|\| >=24.15.0` (lihat `.nvmrc`) |
| pnpm | `>=10.30.0` |

Alasan: Nuxt 4.7.x (`^22.22.3 || ^24.15.0 || >=26.0.0`) dan Vitest 5
(`^22.12.0 || ^24.0.0 || >=26.0.0`) tidak mendukung Node 20.

## 2. Package yang dipublish

| Package | Node.js minimum | Catatan |
| --- | --- | --- |
| `@framework-shield/core` | `>=14.18.0` | Target syntax `node14.18`, tanpa Node API yang lebih baru. |
| `@framework-shield/cli` | `>=14.18.0` | Project legacy bisa menjalankan CLI langsung dengan Node 14. |
| `@framework-shield/vite` | `^20.19.0 \|\| >=22.12.0` | Berjalan di proses build pengguna. |
| `@framework-shield/nuxt` | `^20.19.0 \|\| >=22.12.0` | Berjalan di proses build pengguna. |

Aturan untuk Core dan CLI:

- Setiap runtime dependency harus memiliki `engines.node` yang mencakup `14.18.0`.
- Node API yang tidak tersedia di Node 14.18 (mis. `fetch`, `structuredClone`,
  `Array.prototype.at`, `Object.hasOwn`, `String.prototype.replaceAll`) dilarang.
- Klaim kompatibel hanya sah setelah `dist/` lulus smoke test di Node 14.

Aturan untuk adapter:

- Adapter memeriksa versi Node.js, bundler, dan framework saat start.
- Kombinasi yang tidak didukung menghasilkan pesan error yang jelas dan
  mengarahkan pengguna ke CLI.

## 3. Project target (yang diaudit)

Artefak production dianggap file statis. Node.js yang dipakai project untuk build
tidak berpengaruh pada CLI.

Framework Shield **tidak pernah** mengubah `build.target`, syntax level output,
atau runtime requirement project pengguna secara diam-diam. File yang tidak dapat
dioptimasi tanpa menaikkan syntax level akan dilewati dan dilaporkan.

### Referensi `engines.node` dari npm registry

Data deklaratif dari maintainer, **bukan** hasil pengujian kita.

| Versi | `engines.node` |
| --- | --- |
| Vite 2.x | `>=12.2.0` |
| Vite 3.x – 4.x | `^14.18.0 \|\| >=16.0.0` |
| Vite 5.x | `^18.0.0 \|\| >=20.0.0` |
| Vite 6.x | `^18.0.0 \|\| ^20.0.0 \|\| >=22.0.0` |
| Vite 7.x | `^20.19.0 \|\| >=22.12.0` |
| Nuxt 3.0.x | `^14.16.0 \|\| ^16.10.0 \|\| ^17.0.0 \|\| ^18.0.0 \|\| ^19.0.0` |
| Nuxt 3.8 – 3.14 | `^14.18.0 \|\| >=16.10.0` |
| Nuxt 3.15 – 3.17 | `^18.x \|\| ^20.9.0 \|\| >=22.0.0` (bervariasi per minor) |
| Nuxt 3.18+ / 4.0 | `^20.19.0 \|\| >=22.12.0` |
| Nuxt 4.7.x | `^22.22.3 \|\| ^24.15.0 \|\| >=26.0.0` |

## Kombinasi yang sudah diuji

Belum ada. Tabel ini diisi setelah matriks CI tersedia (Phase 8).

| Framework Shield | Package | Node.js | Framework / bundler | Status |
| --- | --- | --- | --- | --- |
| – | – | – | – | – |
