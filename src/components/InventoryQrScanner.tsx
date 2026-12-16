import { BrowserQRCodeReader } from '@zxing/browser';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { parseInventoryQr } from '../lib/qr';
import type { InventoryQrData } from '../types';
import './InventoryQrScanner.css';

type ScannerControls = {
  stop: () => void;
};

type InventoryQrScannerProps = {
  onDetected: (qr: InventoryQrData) => InventoryScanConfirmation;
  onClose: () => void;
  onRegister: (qr: InventoryQrData, fields: InventoryRegistrationFields) => Promise<string>;
};

export type InventoryRegistrationFields = { name: string; expiryDate: string; location: string };

export type InventoryScanConfirmation = {
  name: string;
  ecode: string;
  batch: string;
  expiry: string;
  quantity: number;
  note?: string;
  registration?: { qr: InventoryQrData; defaults: InventoryRegistrationFields };
};

const SAME_CODE_RELEASE_DELAY_MS = 950;

type SafariWindow = Window & typeof globalThis & {
  webkitAudioContext?: typeof AudioContext;
};

export default function InventoryQrScanner({ onDetected, onClose, onRegister }: InventoryQrScannerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<ScannerControls | null>(null);
  const onDetectedRef = useRef(onDetected);
  const blockedRawRef = useRef('');
  const lastResultAtRef = useRef(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const awaitingConfirmationRef = useRef(false);
  const savingRef = useRef(false);
  const [registration, setRegistration] = useState<InventoryRegistrationFields | null>(null);
  const [saving, setSaving] = useState(false);
  const [registrationError, setRegistrationError] = useState('');
  const okButtonRef = useRef<HTMLButtonElement | null>(null);
  const [status, setStatus] = useState('Abrindo câmera traseira...');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<InventoryScanConfirmation | null>(null);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    if (confirmation) okButtonRef.current?.focus({ preventScroll: true });
  }, [confirmation]);

  function resumeScanner(message = 'Pronto para o próximo item') {
    if (!awaitingConfirmationRef.current) return;
    awaitingConfirmationRef.current = false;
    setConfirmation(null);
    setRegistration(null);
    setRegistrationError('');
    setStatus(message);
  }

  async function submitRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation?.registration || !registration || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setRegistrationError('');
    try {
      const message = await onRegister(confirmation.registration.qr, registration);
      resumeScanner(message);
    } catch (error) {
      setRegistrationError(error instanceof Error ? error.message : 'Não foi possível cadastrar o produto.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function playConfirmationBeep() {
    const AudioContextClass = window.AudioContext || (window as SafariWindow).webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      let audioContext = audioContextRef.current;
      if (!audioContext || audioContext.state === 'closed') {
        audioContext = new AudioContextClass();
        audioContextRef.current = audioContext;
      }

      const playTone = () => {
        if (!audioContext) return;

        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const startAt = audioContext.currentTime;

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(920, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.exponentialRampToValueAtTime(0.18, startAt + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.095);

        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(startAt);
        oscillator.stop(startAt + 0.1);
      };

      if (audioContext.state === 'suspended') {
        void audioContext.resume().then(playTone).catch(() => undefined);
      } else {
        playTone();
      }
    } catch (audioError) {
      console.warn('Não foi possível reproduzir o beep do leitor.', audioError);
    }
  }

  useEffect(() => {
    let mounted = true;
    const reader = new BrowserQRCodeReader(undefined, {
      delayBetweenScanAttempts: 100,
      delayBetweenScanSuccess: 250,
    });

    const releaseTimer = window.setInterval(() => {
      if (
        blockedRawRef.current
        && Date.now() - lastResultAtRef.current > SAME_CODE_RELEASE_DELAY_MS
      ) {
        blockedRawRef.current = '';
        if (mounted && !awaitingConfirmationRef.current) setStatus('Pronto para o próximo item');
      }
    }, 200);

    async function startScanner() {
      const video = videoRef.current;
      if (!video) return;

      try {
        const controls = await reader.decodeFromConstraints(
          {
            audio: false,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          },
          video,
          (result) => {
            if (!result || !mounted) return;

            const rawValue = result.getText().trim();
            if (!rawValue) return;

            const now = Date.now();
            if (awaitingConfirmationRef.current) {
              if (rawValue === blockedRawRef.current) lastResultAtRef.current = now;
              return;
            }
            lastResultAtRef.current = now;

            if (rawValue === blockedRawRef.current) {
              setStatus('Item contabilizado. Afaste o QR para liberar outra leitura igual.');
              return;
            }

            blockedRawRef.current = rawValue;

            try {
              const qr = parseInventoryQr(rawValue);
              awaitingConfirmationRef.current = true;
              setConfirmation(onDetectedRef.current(qr));
              playConfirmationBeep();
              setStatus('Leitura pausada. Confira o produto e toque em OK.');

              if ('vibrate' in navigator) navigator.vibrate(60);
            } catch (parseError) {
              awaitingConfirmationRef.current = false;
              setConfirmation(null);
              setStatus(
                parseError instanceof Error
                  ? `${parseError.message} Leitura não contabilizada.`
                  : 'QR Code inválido. Leitura não contabilizada.',
              );
            }
          },
        );

        if (!mounted) {
          controls.stop();
          return;
        }

        controlsRef.current = controls;
        if (!awaitingConfirmationRef.current) setStatus('Aponte a câmera para o primeiro QR Code');
      } catch (scannerError) {
        console.error(scannerError);
        if (!mounted) return;

        const message = scannerError instanceof Error ? scannerError.message : '';
        if (/permission|notallowed|denied/i.test(message)) {
          setError('Permissão da câmera negada. Libere a câmera nas configurações do navegador.');
        } else if (/notfound|device/i.test(message)) {
          setError('Nenhuma câmera compatível foi encontrada neste aparelho.');
        } else {
          setError('Não foi possível abrir a câmera. Feche outros aplicativos que estejam usando a câmera e tente novamente.');
        }
      }
    }

    void startScanner();

    return () => {
      mounted = false;
      window.clearInterval(releaseTimer);
      controlsRef.current?.stop();
      controlsRef.current = null;
      void audioContextRef.current?.close().catch(() => undefined);
      audioContextRef.current = null;
    };
  }, []);

  function closeScanner() {
    if (savingRef.current) return;
    controlsRef.current?.stop();
    controlsRef.current = null;
    void audioContextRef.current?.close().catch(() => undefined);
    audioContextRef.current = null;
    onClose();
  }

  return (
    <div className="inventory-scanner-backdrop" role="dialog" aria-modal="true" aria-label="Leitor contínuo do inventário">
      <section className="inventory-scanner-dialog">
        <header className="inventory-scanner-header">
          <div>
            <span className="eyebrow">CONTAGEM CONTÍNUA</span>
            <h2>Leia os produtos do estoque</h2>
            <p>Cada leitura soma uma unidade pelo conjunto E-code + lote.</p>
          </div>
          <button type="button" className="inventory-scanner-close" onClick={closeScanner} disabled={saving} aria-label="Fechar leitor">✕</button>
        </header>

        <div className={confirmation ? 'inventory-scanner-view is-reviewing' : 'inventory-scanner-view'}>
          <video ref={videoRef} muted playsInline autoPlay />
          <div className="inventory-scanner-mask" aria-hidden="true">
            <div className="inventory-scanner-frame">
              <span className="inventory-scanner-line" />
            </div>
          </div>


        </div>

        {confirmation && (
          <section className="inventory-scan-confirmation" aria-labelledby="inventory-scan-product">
            <header>
              <span className="eyebrow">{confirmation.registration ? 'PRODUTO NÃO CADASTRADO' : 'QR CONTABILIZADO · LEITURA PAUSADA'}</span>
              <h3 id="inventory-scan-product">{confirmation.name}</h3>
            </header>
            <dl>
              <div><dt>E-code</dt><dd>{confirmation.ecode}</dd></div>
              <div><dt>Lote</dt><dd>{confirmation.batch}</dd></div>
              <div><dt>Validade</dt><dd>{confirmation.expiry}</dd></div>
              <div><dt>Total contado</dt><dd>{confirmation.quantity}</dd></div>
            </dl>
            {confirmation.note && <p>{confirmation.note}</p>}
            {registration ? (
              <form className="inventory-scan-registration" onSubmit={submitRegistration}>
                <label>Nome do produto
                  <input required value={registration.name} onChange={(event) => setRegistration({ ...registration, name: event.target.value })} disabled={saving} />
                </label>
                <label>Validade
                  <input type="date" required value={registration.expiryDate} onChange={(event) => setRegistration({ ...registration, expiryDate: event.target.value })} disabled={saving} />
                </label>
                <label>Prateleira
                  <input required value={registration.location} onChange={(event) => setRegistration({ ...registration, location: event.target.value })} disabled={saving} />
                </label>
                <p>A confirmação dá entrada no estoque oficial agora.</p>
                {registrationError && <p role="alert">{registrationError}</p>}
                <button className="inventory-scanner-finish" type="submit" disabled={saving}>{saving ? 'Registrando entrada...' : 'Cadastrar e dar entrada'}</button>
                <button className="inventory-scanner-secondary" type="button" disabled={saving} onClick={() => { setRegistration(null); setRegistrationError(''); }}>Voltar ao card</button>
              </form>
            ) : (
              <>
                {confirmation.registration && (
                  <button type="button" className="inventory-scanner-finish" onClick={() => setRegistration(confirmation.registration?.defaults ?? null)}>Cadastrar agora</button>
                )}
                <button ref={okButtonRef} type="button" className={confirmation.registration ? 'inventory-scanner-secondary' : 'inventory-scanner-finish'} onClick={() => resumeScanner()}>
                  {confirmation.registration ? 'Deixar pendente por enquanto' : 'OK, liberar próxima leitura'}
                </button>
              </>
            )}
          </section>
        )}

        <p className={error ? 'inventory-scanner-status inventory-scanner-error' : 'inventory-scanner-status'}>
          {error || status}
        </p>

        <p className="inventory-scanner-help">
          Para contar outra unidade com o mesmo QR, afaste a etiqueta da câmera e aproxime novamente.
        </p>

        <button type="button" className="inventory-scanner-finish" onClick={closeScanner} disabled={saving}>
          Voltar para a lista temporária
        </button>
      </section>
    </div>
  );
}
