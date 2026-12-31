/**
 * Cloudflare Pages Function: /api/stt
 * Free Speech-to-Text endpoint powered by Cloudflare Workers AI (OpenAI Whisper).
 * Gives 10,000 free Neurons/day (~214 minutes/day of Whisper Large v3 Turbo at $0),
 * solving iOS Safari & iOS Chrome's broken webkitSpeechRecognition once and for all.
 *
 * One-time Dashboard Setup (15 seconds, $0):
 *   Cloudflare Dashboard -> Workers & Pages -> kmzsshs-english
 *   -> Settings -> Bindings -> Add -> Workers AI -> Variable name: AI -> Save
 */

function jsonRes(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function uint8ToBase64(bytes) {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function extractTranscript(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw.text === 'string') return raw.text.trim();
  if (raw.result && typeof raw.result.text === 'string') return raw.result.text.trim();
  if (Array.isArray(raw.segments)) {
    return raw.segments.map((s) => (s && s.text ? String(s.text).trim() : '')).filter(Boolean).join(' ').trim();
  }
  return '';
}

export async function onRequestGet(context) {
  const { env } = context;
  return jsonRes({
    ok: true,
    aiBound: !!(env && env.AI && typeof env.AI.run === 'function')
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!env || !env.AI || typeof env.AI.run !== 'function') {
      return jsonRes({
        ok: false,
        code: 'AI_NOT_BOUND',
        message: '⚠️ 請老師先在 Cloudflare Pages 後台新增免費 Workers AI 綁定（變數名稱填 AI），iPhone 即可無限次辨識！'
      }, 200);
    }

    const audioBuf = await request.arrayBuffer();
    if (!audioBuf || audioBuf.byteLength < 1600) {
      return jsonRes({
        ok: false,
        code: 'AUDIO_TOO_SHORT',
        message: '🔇 錄音時間太短，請再點 🎤 靠近麥克風唸一次。'
      }, 200);
    }
    if (audioBuf.byteLength > 2200000) {
      return jsonRes({
        ok: false,
        code: 'AUDIO_TOO_LONG',
        message: '⚠️ 錄音過長，請分段再唸一次。'
      }, 200);
    }

    const bytes = new Uint8Array(audioBuf);
    const base64Audio = uint8ToBase64(bytes);

    let text = '';
    let usedModel = '@cf/openai/whisper-large-v3-turbo';
    let lastErrMsg = '';

    try {
      const turboRes = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
        audio: base64Audio,
        task: 'transcribe',
        language: 'en',
        vad_filter: true
      });
      text = extractTranscript(turboRes);
    } catch (err) {
      lastErrMsg = String((err && err.message) || err || '');
      const lower = lastErrMsg.toLowerCase();
      if (lower.indexOf('429') !== -1 || lower.indexOf('quota') !== -1 || lower.indexOf('neuron') !== -1 || lower.indexOf('limit') !== -1) {
        return jsonRes({
          ok: false,
          code: 'QUOTA_EXCEEDED',
          message: '⚠️ 今日免費 AI 語音額度已用完（台灣時間早上 8 點自動歸零），請明天再試或改用電腦／Android 練習。'
        }, 200);
      }
      // Fallback to base Whisper model if turbo ever rejects a payload
      try {
        usedModel = '@cf/openai/whisper';
        const baseRes = await env.AI.run('@cf/openai/whisper', {
          audio: Array.from(bytes)
        });
        text = extractTranscript(baseRes);
      } catch (err2) {
        lastErrMsg = String((err2 && err2.message) || err2 || lastErrMsg);
      }
    }

    if (!text && lastErrMsg) {
      return jsonRes({
        ok: false,
        code: 'AI_ERROR',
        message: '⚠️ 語音辨識暫時異常，請再點一次 🎤。'
      }, 200);
    }

    return jsonRes({
      ok: true,
      text: text,
      model: usedModel
    }, 200);
  } catch (err) {
    return jsonRes({
      ok: false,
      code: 'SERVER_ERROR',
      message: '⚠️ 語音連線異常，請確認網路後再點 🎤。'
    }, 200);
  }
}
