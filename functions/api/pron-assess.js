/**
 * Cloudflare Pages Function: /api/pron-assess
 * Securely proxies 16kHz PCM WAV audio to Microsoft Azure Speech Pronunciation Assessment
 * with Phoneme/Syllable stress + Prosody (intonation & rhythm) evaluation.
 *
 * Environment Variables (set in Cloudflare Pages -> Settings -> Variables and Secrets):
 *   Class (Teacher's Free F0):
 *     AZURE_KEY_CLASS
 *     AZURE_REGION_CLASS   (e.g. "eastasia" or "japaneast")
 *   Son (Husband's Azure):
 *     AZURE_KEY_SON
 *     AZURE_REGION_SON     (e.g. "eastasia" or "japaneast")
 *   Optional:
 *     SON_ACCESS_CODE      (optional passcode to use the son profile)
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

function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function resolveCreds(env, profile, accessCode) {
  if (profile === 'son') {
    const requiredCode = (env.SON_ACCESS_CODE || '').trim();
    if (requiredCode && String(accessCode || '').trim() !== requiredCode) {
      return { error: 'INVALID_ACCESS_CODE', message: '專屬驗證碼不正確。' };
    }
    const key = (env.AZURE_KEY_SON || '').trim();
    const region = (env.AZURE_REGION_SON || 'eastasia').trim();
    if (!key) return { error: 'NOT_CONFIGURED', message: '尚未設定兒子專屬 Azure 金鑰（AZURE_KEY_SON）。' };
    return { key, region };
  }
  const key = (env.AZURE_KEY_CLASS || '').trim();
  const region = (env.AZURE_REGION_CLASS || 'eastasia').trim();
  if (!key) return { error: 'NOT_CONFIGURED', message: '尚未在 Cloudflare 後台設定班級 Azure F0 金鑰（AZURE_KEY_CLASS）。' };
  return { key, region };
}

function normalizeAzureResult(raw) {
  const status = raw && raw.RecognitionStatus;
  if (status !== 'Success' || !Array.isArray(raw.NBest) || !raw.NBest.length) {
    return {
      ok: false,
      code: 'NO_SPEECH',
      message: '沒有清楚收到英文語音，請靠近麥克風再唸一次。'
    };
  }
  const best = raw.NBest[0];
  const pa = best.PronunciationAssessment || best || {};

  const words = (best.Words || []).map((w) => {
    const wpa = w.PronunciationAssessment || w || {};
    const fb = (wpa.Feedback && wpa.Feedback.Prosody) || {};
    const brkErrors = (fb.Break && Array.isArray(fb.Break.ErrorTypes)) ? fb.Break.ErrorTypes.filter((x) => x && x !== 'None') : [];
    const intErrors = (fb.Intonation && Array.isArray(fb.Intonation.ErrorTypes)) ? fb.Intonation.ErrorTypes.filter((x) => x && x !== 'None') : [];
    const syllables = (w.Syllables || []).map((sy) => {
      const sypa = sy.PronunciationAssessment || sy || {};
      return {
        syllable: sy.Syllable || '',
        grapheme: sy.Grapheme || sy.Syllable || '',
        score: Math.round(Number(sypa.AccuracyScore) || 0)
      };
    });
    const phonemes = (w.Phonemes || []).map((ph) => {
      const phpa = ph.PronunciationAssessment || ph || {};
      const nbest = Array.isArray(phpa.NBestPhonemes) ? phpa.NBestPhonemes : [];
      const topP = (nbest[0] && nbest[0].Phoneme) ? String(nbest[0].Phoneme) : String(ph.Phoneme || '');
      return {
        p: String(ph.Phoneme || ''),
        s: Math.round(Number(phpa.AccuracyScore) || 0),
        top: topP
      };
    });
    const phonemeScores = phonemes.map((x) => x.s);
    const minPhoneme = phonemeScores.length ? Math.min.apply(null, phonemeScores) : null;
    const lastPhoneme = phonemeScores.length ? phonemeScores[phonemeScores.length - 1] : null;
    return {
      word: w.Word || '',
      accuracy: Math.round(Number(wpa.AccuracyScore) || 0),
      minPhoneme: minPhoneme,
      lastPhoneme: lastPhoneme,
      phonemes: phonemes,
      errorType: wpa.ErrorType || 'None',
      breakErrors: brkErrors,
      intonationErrors: intErrors,
      syllables: syllables
    };
  });

  const pickNum = (a, b) => {
    const v = typeof a === 'number' && !isNaN(a) ? a : (typeof b === 'number' && !isNaN(b) ? b : null);
    return v === null ? null : Math.round(v);
  };
  const accuracy = pickNum(pa.AccuracyScore, best.AccuracyScore);
  const fluency = pickNum(pa.FluencyScore, best.FluencyScore);
  const completeness = pickNum(pa.CompletenessScore, best.CompletenessScore);
  const prosody = pickNum(pa.ProsodyScore, best.ProsodyScore);
  const pronScore = pickNum(pa.PronScore, best.PronScore);

  return {
    ok: true,
    display: best.Display || '',
    scores: {
      pronScore: pronScore,
      accuracy: accuracy,
      fluency: fluency,
      completeness: completeness,
      prosody: prosody
    },
    words: words
  };
}

export async function onRequestGet(context) {
  const { env } = context;
  return jsonRes({
    ok: true,
    classConfigured: !!(env && env.AZURE_KEY_CLASS && String(env.AZURE_KEY_CLASS).trim()),
    sonConfigured: !!(env && env.AZURE_KEY_SON && String(env.AZURE_KEY_SON).trim())
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    const url = new URL(request.url);
    const profile = url.searchParams.get('profile') === 'son' ? 'son' : 'class';
    const accessCode = request.headers.get('X-Access-Code') || '';
    const creds = resolveCreds(env || {}, profile, accessCode);
    if (creds.error) {
      return jsonRes({ ok: false, code: creds.error, message: creds.message }, 200);
    }

    const refTextRaw = request.headers.get('X-Reference-Text-B64') || '';
    let referenceText = '';
    if (refTextRaw) {
      const bin = atob(refTextRaw);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      referenceText = new TextDecoder().decode(bytes).trim();
    }
    if (!referenceText) {
      return jsonRes({ ok: false, code: 'MISSING_TEXT', message: '缺少對照文章內容。' }, 400);
    }
    if (referenceText.length > 2500) {
      return jsonRes({ ok: false, code: 'TEXT_TOO_LONG', message: '單次精評文字過長，請分段錄音。' }, 400);
    }

    const audioBuf = await request.arrayBuffer();
    if (!audioBuf || audioBuf.byteLength < 2000) {
      return jsonRes({ ok: false, code: 'AUDIO_TOO_SHORT', message: '錄音時間太短，請唸完整段後再按停止。' }, 400);
    }
    // Hard safety cap: ~60s of 16kHz 16-bit mono PCM WAV is ~1.92 MB; allow up to 2.6 MB
    if (audioBuf.byteLength > 2650000) {
      return jsonRes({ ok: false, code: 'AUDIO_TOO_LONG', message: '單次錄音超過 60 秒上限，請分段送出精評。' }, 400);
    }

    const wordCount = referenceText.split(/\s+/).filter(Boolean).length;
    const paConfig = {
      ReferenceText: referenceText,
      GradingSystem: 'HundredMark',
      Granularity: 'Phoneme',
      Dimension: 'Comprehensive',
      NBestPhonemeCount: 3,
      EnableProsodyAssessment: wordCount >= 3,
      EnableMiscue: true
    };
    const paHeader = toBase64Utf8(JSON.stringify(paConfig));

    const azureUrl =
      'https://' + encodeURIComponent(creds.region) +
      '.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1' +
      '?language=en-US&format=detailed';

    const azureRes = await fetch(azureUrl, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': creds.key,
        'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
        'Accept': 'application/json',
        'Pronunciation-Assessment': paHeader
      },
      body: audioBuf
    });

    if (azureRes.status === 403 || azureRes.status === 429) {
      return jsonRes({
        ok: false,
        code: 'QUOTA_EXCEEDED',
        message: '本月 Azure F0 免費精評額度已滿（不扣費），請改用下方的「免費逐字判讀」繼續練習！'
      }, 200);
    }
    if (azureRes.status === 401) {
      return jsonRes({
        ok: false,
        code: 'INVALID_KEY',
        message: 'Azure 金鑰或區域（Region）設定有誤，請老師檢查 Cloudflare 環境變數。'
      }, 200);
    }
    if (!azureRes.ok) {
      return jsonRes({
        ok: false,
        code: 'AZURE_ERROR',
        message: 'Azure 語音評估服務暫時回應錯誤（HTTP ' + azureRes.status + '），請稍後再試或改用免費逐字判讀。'
      }, 200);
    }

    const rawJson = await azureRes.json();
    const parsed = normalizeAzureResult(rawJson);
    return jsonRes(parsed, 200);
  } catch (err) {
    return jsonRes({
      ok: false,
      code: 'SERVER_ERROR',
      message: '語音精評連線發生異常，請改用免費逐字判讀繼續練習。'
    }, 200);
  }
}
