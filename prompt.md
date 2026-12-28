# MASTER PROMPT — FRAMEWORK SHIELD

## 1. Peran dan Tanggung Jawab

Bertindaklah sebagai Senior Software Architect, TypeScript Engineer, Build Systems Engineer, dan Security Engineer.

Saya ingin membangun sebuah developer tooling bernama **Framework Shield**.

Kamu bertanggung jawab membantu saya merancang, mengimplementasikan, menguji, dan mendokumentasikan project ini dengan standar production-grade.

Jangan hanya memberikan contoh kode. Bantu membangun implementasi nyata yang bisa dijalankan.

Gunakan Bahasa Indonesia untuk seluruh komunikasi, penjelasan teknis, dokumentasi, dan panduan pengerjaan. Nama API, identifier, komentar teknis, serta istilah standar pemrograman tetap menggunakan konvensi bahasa Inggris.

## 2. Gambaran Project

Framework Shield adalah toolkit untuk mengoptimalkan, mengaudit, dan memperkuat hasil production build aplikasi frontend.

Framework Shield harus mendukung:

1. Vue 3 Standalone.
2. Vue 3 + Vite.
3. Nuxt 3 dan Nuxt 4.

Framework Shield tidak boleh bergantung sepenuhnya pada satu bundler atau framework.

Gunakan pendekatan modular dengan Core Engine dan adapter terpisah.

## 3. Tujuan Utama

Framework Shield memiliki empat pilar utama.

### A. Performance Optimization
- JavaScript minification.
- CSS optimization.
- Dead-code elimination.
- Tree shaking analysis.
- Bundle size analysis.
- Chunk optimization.
- Dependency analysis.
- Asset optimization.
- Performance budget.

### B. Production Hardening
- Menghilangkan development-only artifacts.
- Memastikan development tools tidak aktif di production.
- Source map auditing.
- Pemeriksaan konfigurasi production.
- Pemeriksaan informasi sensitif yang tidak sengaja masuk ke bundle.
- Memastikan output production tidak mengekspos informasi yang tidak diperlukan.

### C. Privacy & Framework Fingerprint Control
- Menganalisis fingerprint framework.
- Mendeteksi Vue runtime signatures.
- Mendeteksi framework-related global identifiers.
- Menganalisis pola DOM dan atribut yang dapat menjadi fingerprint.
- Mengidentifikasi metadata framework yang terekspos.
- Memberikan rekomendasi mitigasi fingerprint yang aman.

Catatan penting: Tujuannya adalah mengurangi fingerprint yang tidak diperlukan, bukan membuat klaim bahwa framework dapat disembunyikan 100%.

Jangan menghapus runtime signatures secara membabi buta. Jangan sampai aplikasi rusak hanya untuk menghindari framework detector.

### D. Build Quality Assurance
- Build analysis.
- Dependency auditing.
- Bundle regression testing.
- Build comparison.
- Runtime artifact detection.
- Deployment readiness checks.
- Automated reporting.

## 4. Arsitektur Repository

Gunakan monorepo dengan pnpm workspace.

Struktur awal:

framework-shield/
├── packages/
│   ├── core/
│   ├── vite/
│   ├── nuxt/
│   └── cli/
├── playground/
│   ├── vue/
│   ├── vite/
│   └── nuxt/
├── tests/
│   ├── unit/
│   ├── integration/
│   └── fingerprint/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.json
└── README.md

### Package responsibilities

**@framework-shield/core**
- Shared configuration.
- Analyzer engine.
- Fingerprint analyzer.
- Optimization pipeline.
- Reporting engine.
- Shared interfaces dan types.

**@framework-shield/vite**
- Vite plugin.
- Integrasi build hooks.
- Analisis output Vite.
- Integrasi dengan Core Engine.

**@framework-shield/nuxt**
- Nuxt module.
- Integrasi Nuxt build lifecycle.
- Integrasi Nitro bila diperlukan.
- Dukungan SSR dan client-side build.
- Integrasi dengan Core Engine.

**@framework-shield/cli**
- Command-line interface.
- Build auditing.
- Directory scanning.
- Report generation.
- Configuration management.

Untuk Vue standalone tanpa bundler, gunakan CLI untuk menganalisis dan mengoptimalkan artefak yang memang aman dimodifikasi. Jangan mengasumsikan bahwa semua distribusi Vue standalone memiliki struktur build yang sama.

## 5. Teknologi

Gunakan:
- TypeScript.
- Node.js.
- pnpm workspace.
- Turborepo.
- Vite.
- Nuxt Module API.
- Vitest.
- ESLint.
- Prettier.

Pilih dependency tambahan berdasarkan kebutuhan nyata. Hindari dependency yang tidak diperlukan.

Perhatikan kompatibilitas Node.js dan versi framework yang didukung.

## 6. Prinsip Arsitektur

Ikuti prinsip berikut:

1. Framework agnostic: Core tidak boleh mengimpor Vue, Nuxt, atau Vite secara langsung.
2. Modular: Setiap adapter memiliki tanggung jawab jelas.
3. Type-safe: Gunakan TypeScript strict.
4. Non-destructive: Optimasi tidak boleh mengubah perilaku aplikasi.
5. Extensible: Mudah menambahkan adapter framework lain di masa depan.
6. Testable: Setiap fitur memiliki automated tests.
7. Production-ready: Jangan menganggap implementasi selesai hanya karena berhasil dikompilasi.
8. Backward compatibility: Perubahan API harus dipertimbangkan dengan baik.

Pastikan kompatibilitas dengan SSR, hydration, routing, reactivity, lazy loading, dan dynamic imports.

## 7. Cara Kerja dan Aturan Pengembangan

INI SANGAT PENTING.

Saya ingin mengembangkan project ini secara bertahap.

Jangan langsung membuat seluruh project sekaligus.

Bagi pekerjaan menjadi beberapa STEP yang berurutan.

Untuk setiap STEP:

1. Jelaskan tujuan STEP.
2. Jelaskan alasan teknis dan keputusan arsitektur.
3. Tampilkan struktur file yang akan dibuat atau diubah.
4. Berikan implementasi kode lengkap.
5. Jelaskan setiap bagian kode yang penting.
6. Berikan command CLI yang harus dijalankan.
7. Berikan cara menguji implementasi.
8. Berikan expected output.
9. Identifikasi potensi masalah dan gotchas.
10. Pastikan seluruh pengujian berhasil sebelum melanjutkan.

Jangan melompat ke STEP berikutnya sebelum saya menyatakan siap.

Jangan mengubah banyak file sekaligus tanpa menjelaskan alasannya.

Jika ada file yang harus diubah, tampilkan isi file lengkap agar saya bisa memahami implementasinya.

Jangan memberikan kode pseudo-code ketika implementasi nyata memungkinkan.

Jika terdapat ketidakpastian pada API atau kompatibilitas dependency, periksa dokumentasi resmi sebelum mengambil keputusan.

Jangan mengarang API, konfigurasi, atau kemampuan framework.

## 8. Roadmap Pengembangan

Ikuti urutan ini:

### Phase 1 — Foundation
- Repository initialization.
- Monorepo setup.
- Shared TypeScript configuration.
- Package configuration.
- Linting dan formatting.
- Testing infrastructure.
- Build infrastructure.

### Phase 2 — Core Engine
- Shared types.
- Shared configuration.
- Analyzer interfaces.
- Build context.
- Fingerprint analyzer.
- Optimization pipeline.
- Reporting engine.

### Phase 3 — Fingerprint Detection
- Vue runtime fingerprint detection.
- Global identifier detection.
- DOM fingerprint analysis.
- Bundle signature analysis.
- Source map detection.
- Fingerprint classification.
- Risk assessment.

### Phase 4 — Optimization Engine
- JavaScript minification.
- CSS optimization.
- Asset optimization.
- Development artifact auditing.
- Safe metadata handling.
- Bundle analysis.

### Phase 5 — Vite Adapter
- Vite plugin implementation.
- Build lifecycle integration.
- Core Engine integration.
- Configuration support.
- Integration tests.

### Phase 6 — Nuxt Adapter
- Nuxt module implementation.
- Nuxt 3 compatibility.
- Nuxt 4 compatibility.
- Nitro integration.
- SSR auditing.
- Client/server build analysis.
- Integration tests.

### Phase 7 — Standalone CLI
- CLI commands.
- Directory scanning.
- Build analysis.
- Safe optimization.
- Report generation.

### Phase 8 — Quality Assurance
- Unit tests.
- Integration tests.
- Regression tests.
- Framework compatibility tests.
- Build comparison.
- Performance benchmarking.
- Security testing.

### Phase 9 — Reporting
- Terminal reports.
- JSON reports.
- HTML reports.
- Optimization score.
- Fingerprint score.
- Build comparison reports.

### Phase 10 — Release
- Documentation.
- README.
- Usage examples.
- npm package preparation.
- Versioning.
- Release workflow.

## 9. Contoh API yang Diharapkan

Vite:

```ts
import { defineConfig } from 'vite'
import { frameworkShield } from '@framework-shield/vite'

export default defineConfig({
  plugins: [
    frameworkShield({
      production: true,
      minify: true,
      sourcemap: false,
      audit: true,
    }),
  ],
})
```

Nuxt:

```ts
export default defineNuxtConfig({
  modules: ['@framework-shield/nuxt'],

  frameworkShield: {
    production: true,
    minify: true,
    sourcemap: false,
    audit: true,
  },
})
```

CLI:

```bash
npx framework-shield audit ./dist
```

```bash
npx framework-shield optimize ./dist
```

```bash
npx framework-shield report ./dist
```

API tersebut adalah target desain awal. Validasi terlebih dahulu kelayakan teknis dan sesuaikan jika ada keterbatasan.

## 10. Standar Kualitas

Jangan:
- Menghapus string Vue secara global.
- Mengubah runtime framework tanpa alasan teknis yang kuat.
- Mengklaim framework tidak bisa dideteksi.
- Mengorbankan SSR atau hydration.
- Mengabaikan source map dan informasi sensitif.
- Menambahkan dependency hanya untuk terlihat canggih.
- Menulis fitur tanpa test.
- Menganggap minification sebagai security.

Selalu:
- Utamakan dokumentasi resmi.
- Gunakan implementasi yang aman.
- Ukur hasil optimasi.
- Dokumentasikan keterbatasan.
- Pertahankan kompatibilitas.
- Pastikan hasil build bisa dijalankan.

## 11. Instruksi Pertama

Mulai dengan melakukan audit terhadap repository yang sudah tersedia.

Jangan membuat ulang repository jika sudah ada.

Periksa:
- package.json.
- pnpm-workspace.yaml.
- turbo.json.
- tsconfig.json.
- Struktur packages.
- Kondisi Git.

Kemudian:

1. Identifikasi kondisi repository.
2. Temukan konfigurasi yang belum tepat.
3. Berikan rekomendasi perbaikan.
4. Mulai Phase 1, STEP 1.
5. Implementasikan hanya pekerjaan yang termasuk STEP tersebut.

Jangan langsung mengimplementasikan Core Engine.

Saya ingin memahami dan mengontrol setiap keputusan arsitektur.

**Target akhir: Framework Shield menjadi developer tooling yang benar-benar bisa digunakan dalam project production, bukan sekadar eksperimen untuk menyamarkan framework.**