// Bakım aracı: sunucu kapalıyken çalıştır. Yeni PIN ilk stdin satırından gelir.
import { createInterface } from 'node:readline';
import { findRoot, hostProfilesFile } from '../config.js';
import { HostProfiles, hostKey, validPin } from '../hostProfiles.js';

const key = hostKey(process.argv[2]);
if (!key || process.stdin.isTTY) {
  console.error('Kullanım: yeni PIN’i stdin üzerinden gönder; argüman yalnız host adı olmalı.');
  process.exit(2);
}
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pin: string | undefined;
for await (const line of input) { pin = line; break; }
input.close();
if (!validPin(pin)) {
  console.error('Geçersiz PIN: 4–6 rakam kullan; tekrar ve basit diziler kabul edilmez.');
  process.exit(2);
}
try {
  const file = hostProfilesFile(findRoot(), process.env.NODE_ENV === 'production');
  if (!new HostProfiles(file).resetPin(key, pin)) {
    console.error('Host hesabı bulunamadı.');
    process.exit(1);
  }
  console.log('PIN sıfırlandı. Bu hesabın eski oturumları kapatıldı.');
} catch {
  console.error('Host profilleri kaydedilemedi.');
  process.exit(1);
}
