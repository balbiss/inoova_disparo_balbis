import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || './uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** Caminho seguro dentro da pasta de uploads (o nome vem do banco, nunca do usuário). */
export function arquivoUpload(nome: string) {
  const p = path.resolve(UPLOAD_DIR, path.basename(nome));
  if (!p.startsWith(UPLOAD_DIR)) throw new Error('caminho inválido');
  return p;
}

const cache = new Map<string, string>();
/** Arquivo em base64 (guardado em memória: a mesma mídia vai pra todos os contatos da campanha). */
export function base64DoUpload(nome: string) {
  let b = cache.get(nome);
  if (!b) {
    b = fs.readFileSync(arquivoUpload(nome)).toString('base64');
    if (cache.size > 20) cache.clear();
    cache.set(nome, b);
  }
  return b;
}

/** O WhatsApp só toca NOTA DE VOZ (ptt) em OGG/Opus; qualquer outro formato (MP3, WAV, M4A…)
 *  enviado como ptt aparece como "áudio não suportado". Como o AstraCalls não converte, nós
 *  convertemos aqui pra OGG/Opus (mono, 48 kHz) com o ffmpeg e mandamos como nota de voz.
 *  Se o ffmpeg não estiver disponível ou falhar, caímos pro áudio normal (ptt=false), que o
 *  WhatsApp toca em qualquer formato — nunca "não suportado". Resultado cacheado por arquivo. */
const audioCache = new Map<string, { base64: string; mimetype: string; ptt: boolean }>();
export function audioParaEnvio(nome: string, mime?: string | null): { base64: string; mimetype: string; ptt: boolean } {
  const cached = audioCache.get(nome);
  if (cached) return cached;
  let out: { base64: string; mimetype: string; ptt: boolean };
  if (mime && /ogg|opus/i.test(mime)) {
    // já é nota de voz válida
    out = { base64: base64DoUpload(nome), mimetype: 'audio/ogg; codecs=opus', ptt: true };
  } else {
    const entrada = arquivoUpload(nome);
    const saida = path.join(os.tmpdir(), `disparo-ptt-${Date.now()}-${Math.random().toString(36).slice(2)}.ogg`);
    try {
      execFileSync(process.env.FFMPEG_PATH || 'ffmpeg',
        ['-hide_banner', '-loglevel', 'error', '-y', '-i', entrada, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', saida],
        { timeout: 60_000 });
      const b64 = fs.readFileSync(saida).toString('base64');
      out = { base64: b64, mimetype: 'audio/ogg; codecs=opus', ptt: true };
    } catch {
      // sem ffmpeg ou conversão falhou → manda como áudio comum (toca, não é nota de voz)
      out = { base64: base64DoUpload(nome), mimetype: mime || undefined as unknown as string, ptt: false };
    } finally {
      try { fs.unlinkSync(saida); } catch { /* ignore */ }
    }
  }
  if (audioCache.size > 20) audioCache.clear();
  audioCache.set(nome, out);
  return out;
}
