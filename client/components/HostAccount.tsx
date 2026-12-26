import { studio } from '../lib/theme';
import { useState, type FormEvent } from 'react';
import { Logo } from './Logo';

export type AuthFields = { name: string; pin: string; pinRepeat?: string; invite?: string };

function PinField({ label, name, autoComplete = 'new-password' }: { label: string; name: string; autoComplete?: string }) {
  return <label className="grid gap-1 text-sm font-semibold text-ink-300">{label}
    <input className="field" name={name} type="password" required inputMode="numeric" pattern="[0-9]{4,6}" maxLength={6} autoComplete={autoComplete} />
  </label>;
}

export function HostEntry({ authenticate }: { authenticate: (route: 'login' | 'register' | 'quick', fields: AuthFields) => Promise<string | null> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(await authenticate('quick', { name: String(new FormData(e.currentTarget).get('name')), pin: '' }));
    setBusy(false);
  };
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <div className={studio ? 'st-marquee st-marquee-sm chase-loop anim-rise w-full max-w-xl' : 'contents'}>
      <section className={`host-entry anim-rise glass w-full rounded-[2rem] p-8 ${studio ? '' : 'max-w-md'}`}>
        <Logo />
        <p className="eyebrow mt-8">Host paneli</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">Gecenin sunucusu sensin</h1>
        <form onSubmit={submit} className="mt-6 grid gap-4">
          <label className="grid gap-1 text-sm font-semibold text-ink-300">Host adı<input className="field" name="name" required maxLength={64} autoComplete="username" autoFocus /></label>
          {error && <p className="text-sm font-semibold text-[#ff9aa9]" role="alert">{error}</p>}
          <button className="btn-gold h-14 rounded-2xl" disabled={busy}>{busy ? 'Açılıyor…' : 'Oda aç'}</button>
        </form>
      </section>
      </div>
    </div>
  );
}

export function HostEntryClassic({ authenticate }: { authenticate: (route: 'login' | 'register', fields: AuthFields) => Promise<string | null> }) {
  const [mode, setMode] = useState<'login' | 'register' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forgot, setForgot] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (next: typeof mode) => { setMode(next); setError(null); setForgot(false); };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!mode || busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    const name = String(form.get('name'));
    const pin = String(form.get('pin'));
    const extra = mode === 'register' ? { invite: String(form.get('invite')), pinRepeat: String(form.get('pinRepeat')) } : {};
    setError(await authenticate(mode, { name, pin, ...extra }));
    setBusy(false);
  };
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-10">
      <div className={studio ? 'st-marquee st-marquee-sm chase-loop anim-rise w-full max-w-xl' : 'contents'}>
      <section className={`host-entry anim-rise glass w-full rounded-[2rem] p-8 ${studio ? '' : 'max-w-md'}`}>
        <Logo />
        <p className="eyebrow mt-8">Host paneli</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight">{mode === 'login' ? 'Giriş yap' : mode === 'register' ? 'Host hesabı oluştur' : 'Gecenin sunucusu sensin'}</h1>
        {mode === null ? <div className="mt-6 grid gap-3">
          <button className="btn-gold h-14 rounded-2xl" onClick={() => change('login')}>Giriş yap</button>
          <button className="btn-ghost h-14 rounded-2xl" onClick={() => change('register')}>Host hesabı oluştur</button>
        </div> : <form key={mode} onSubmit={submit} className="mt-6 grid gap-4">
          {mode === 'register' && <label className="grid gap-1 text-sm font-semibold text-ink-300">Davet şifresi<input className="field" name="invite" type="password" required autoComplete="off" /></label>}
          <label className="grid gap-1 text-sm font-semibold text-ink-300">Host adı<input className="field" name="name" required maxLength={64} autoComplete="username" /></label>
          <PinField name="pin" label="PIN" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          {mode === 'register' && <><PinField name="pinRepeat" label="PIN tekrar" /><p className="text-xs text-ink-400">4–6 rakam; tekrar veya basit diziler kullanma.</p></>}
          {error && <p className="text-sm font-semibold text-[#ff9aa9]" role="alert">{error}</p>}
          <button className="btn-gold h-14 rounded-2xl" disabled={busy}>{busy ? 'Kontrol ediliyor…' : mode === 'login' ? 'Giriş yap' : 'Hesap oluştur'}</button>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <button type="button" onClick={() => change(null)} disabled={busy} className="text-ink-300">← Geri</button>
            {mode === 'login' && <button type="button" onClick={() => setForgot(!forgot)} className="text-gold-200 underline">PIN’imi unuttum</button>}
          </div>
          {forgot && <p role="status" className="text-ink-300">Göktürk'e yaz</p>}
        </form>}
      </section>
      </div>
    </div>
  );
}

export function ChangePin({ onChange }: { onChange: (body: { oldPin: string; pin: string; pinRepeat: string }) => Promise<string | null> }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  return <div className="relative">
    <button className="btn-ghost h-9 rounded-full px-3 text-xs" aria-expanded={open} onClick={() => { setOpen(!open); setMessage(''); }}>PIN değiştir</button>
    {open && <form className="absolute top-12 right-0 z-30 grid w-64 gap-3 rounded-2xl bg-night-950 p-4 shadow-2xl ring-1 ring-white/15" onSubmit={async (e) => {
      e.preventDefault();
      if (busy) return;
      const target = e.currentTarget;
      const f = new FormData(target);
      setBusy(true);
      const text = await onChange({ oldPin: String(f.get('oldPin')), pin: String(f.get('pin')), pinRepeat: String(f.get('pinRepeat')) });
      if (!text) target.reset();
      setMessage(text ?? 'PIN değiştirildi.');
      setBusy(false);
    }}>
      <PinField name="oldPin" label="Eski PIN" autoComplete="current-password" />
      <PinField name="pin" label="Yeni PIN" />
      <PinField name="pinRepeat" label="Yeni PIN tekrar" />
      <button className="btn-gold h-10 rounded-xl" disabled={busy}>Kaydet</button>
      {message && <p role="status" className="text-sm text-ink-300">{message}</p>}
    </form>}
  </div>;
}
