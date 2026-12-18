# Security Specification — NetBill Pro Firestore (Cross-Email Sync)

## 1. Data Invariants
1. Every workspace `/workspaces/{ownerUid}` is owned by `ownerUid` (`request.auth.uid == ownerUid` with `email_verified == true`) and contains a bounded list `allowedEmails` (`1..10` items) which must always include `ownerEmail.lower()`.
2. Only verified members (`request.auth.uid == ownerUid` or `request.auth.token.email.lower() in workspace.allowedEmails`) can read/write inside `/workspaces/{ownerUid}` subcollections.
3. Only the workspace owner (`request.auth.uid == ownerUid`) can add or remove emails in `allowedEmails` (on the workspace root and replicated across subcollections). Shared email members cannot modify `allowedEmails` or remove the owner.
4. Subcollection `allow list` queries strictly evaluate `resource.data` (`ownerUid == request.auth.uid` or `request.auth.token.email.lower() in resource.data.allowedEmails`) with zero `get()`/`exists()` calls inside `allow list`.
5. `ownerUid` and `createdAt` remain immutable on update; `createdAt` / `updatedAt` are strictly validated against `request.time`.
6. Public invoices in `/publicInvoices/{invoiceId}` allow only single-document `get` (`allow list: if false`) and exclude customer PII (`noWa`, `alamat`).
7. Employee attendance records in `/workspaces/{ownerUid}/absensi/{absensiId}` are scoped strictly to verified workspace members, keep `idAbsensi`, `tanggal`, `idUser`, `ownerUid`, and `createdAt` immutable, and enforce coordinate/string/photo size bounds.
8. Technician dispatch location cards in `/publicLocations/{locationId}` allow only single-document `get` (`allow list: if false`) by opaque short link ID and restrict writes to verified workspace members with strict schema/coordinate bounds.
9. Manual additional cash-in records (`/workspaces/{ownerUid}/pemasukan/{inId}`), employee daily wage configs (`/workspaces/{ownerUid}/tarifGaji/{staffId}`), and payroll slips (`/workspaces/{ownerUid}/gaji/{slipId}`) are scoped strictly to verified workspace members, validate `allowedEmails`, and enforce strict numeric/string/array size bounds.
10. Public online salary payment receipts (`/publicGajiSlips/{slipId}`) allow only single-document `get` (`allow list: if false`) by opaque short link ID and restrict writes to verified workspace members.

## 2. Adversarial Payloads Checked
1. Unauthenticated read/write to `/workspaces/{ownerUid}/pelanggan/{id}` -> `PERMISSION_DENIED`.
2. Uninvited email (`emailC`) reading/listing `/workspaces/{uidA}/pelanggan` -> `PERMISSION_DENIED`.
3. Unverified email token (`email_verified: false`) matching an invited email -> `PERMISSION_DENIED`.
4. Invited Email B attempting to modify `allowedEmails` on `/workspaces/{uidA}` -> `PERMISSION_DENIED`.
5. Invited Email B attempting to strip `ownerEmail` out of `allowedEmails` when creating a `pelanggan` doc -> `PERMISSION_DENIED` (`incoming().allowedEmails == workspace.allowedEmails`).
6. Owner attempting to inject >10 emails or non-string items into `allowedEmails` -> `PERMISSION_DENIED`.
7. Ghost field injection (`isAdmin: true`) on `staff`, `pelanggan`, `absensi`, `pemasukan`, `tarifGaji`, or `gaji` create -> rejected by `keys().hasOnly(...)`.
8. Client-forged `createdAt` or `updatedAt` timestamp != `request.time` -> `PERMISSION_DENIED`.
9. Mutating `ownerUid` or `idUser` on `absensi` or `gaji` update -> `PERMISSION_DENIED`.
10. Oversized string (> maxLength) in `nama`, `alamat`, `idPelanggan`, or `fotoMasuk` -> `PERMISSION_DENIED`.
11. Invalid `tanggalJatuhTempo` (`0` or `35`), negative `nominal` / `tarifHarian` / `totalDiterima`, or out-of-range GPS lat/lng (`latMasuk > 90`) -> `PERMISSION_DENIED`.
12. Listing `/publicInvoices`, `/publicLocations`, or `/publicGajiSlips` collection to scrape records -> `PERMISSION_DENIED`.

