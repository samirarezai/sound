import { RATE, mono, windows, rank, wav } from './audio.mjs';
import { labelsFa } from './labels-fa.mjs';

const integer = new Intl.NumberFormat('fa-IR');
const twoDigits = new Intl.NumberFormat('fa-IR', { minimumIntegerDigits: 2 });
const decimal = new Intl.NumberFormat('fa-IR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('fa-IR', { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });

class UserFacingError extends Error {}

const $ = id => document.getElementById(id);
let modelPromise, active, busy = false, playbackURL, latest;
const history = [];
const canvas = $('wave');
let waveform = new Float32Array(0);
function draw(samples = waveform) {
  waveform = samples;
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  canvas.width = width * ratio; canvas.height = height * ratio;
  const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
  ctx.strokeStyle = '#83a85b'; ctx.lineWidth = 2; ctx.lineCap = 'round';
  const bars = Math.floor(width / 5);
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const start = Math.floor(i * samples.length / bars);
    const end = Math.floor((i + 1) * samples.length / bars);
    for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j]));
    const amplitude = Math.max(1, Math.min(30, peak * 80));
    ctx.beginPath(); ctx.moveTo(i * 5 + 2, height / 2 - amplitude); ctx.lineTo(i * 5 + 2, height / 2 + amplitude); ctx.stroke();
  }
}
new ResizeObserver(() => draw()).observe(canvas);
function status(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
function lock(value) {
  busy = value; document.body.classList.toggle('busy', value);
  for (const id of ['record', 'upload', 'sample']) $(id).disabled = value;
}
async function model() {
  if (!modelPromise) {
    $('model-state').textContent = 'در حال بارگیری مدل…';
    modelPromise = (async () => {
      const { AudioClassifier, FilesetResolver } = await import('./vendor/audio_bundle.mjs');
      const files = await FilesetResolver.forAudioTasks(new URL('./vendor/wasm', import.meta.url).href, false);
      return AudioClassifier.createFromOptions(files, { baseOptions: { modelAssetPath: new URL('./vendor/yamnet.tflite', import.meta.url).href }, maxResults: 521 });
    })();
  }
  try { const loaded = await modelPromise; $('model-state').textContent = '● مدل آماده است'; return loaded; }
  catch (error) { modelPromise = undefined; $('model-state').textContent = 'مدل در دسترس نیست · دوباره امتحان کنید'; throw error; }
}
function player(blob) {
  $('player').pause();
  if (playbackURL) URL.revokeObjectURL(playbackURL);
  playbackURL = URL.createObjectURL(blob); $('player').src = playbackURL; $('player').hidden = false;
}
async function resample(samples, rate) {
  if (rate === RATE) return samples;
  const context = new OfflineAudioContext(1, Math.ceil(samples.length * RATE / rate), RATE);
  const buffer = context.createBuffer(1, samples.length, rate); buffer.copyToChannel(samples, 0);
  const source = context.createBufferSource(); source.buffer = buffer; source.connect(context.destination); source.start();
  return (await context.startRendering()).getChannelData(0);
}
async function analyze(samples, rate, source) {
  status('در حال آماده کردن مدل. اولین اجرا ممکن است چند ثانیه طول بکشد.');
  $('wave-state').textContent = 'در حال تحلیل'; draw(samples);
  const classifier = await model();
  const converted = await resample(samples, rate);
  const frames = []; const chunks = windows(converted);
  for (let i = 0; i < chunks.length; i++) {
    status(`در حال تحلیل صدا · بخش ${integer.format(i + 1)} از ${integer.format(chunks.length)}`);
    await new Promise(resolve => setTimeout(resolve, 0));
    frames.push(classifier.classify(chunks[i], RATE));
  }
  const predictions = rank(frames).map(prediction => ({ ...prediction, labelFa: labelsFa.get(prediction.label) ?? prediction.label }));
  if (!predictions.length) throw new UserFacingError('مدل نتیجه‌ای پیدا نکرد. قطعهٔ دیگری را امتحان کنید.');
  latest = { source, analyzedSeconds: samples.length / rate, model: 'YAMNet (pretrained)', aggregation: 'Mean score across non-overlapping 0.975-second windows; final window zero-padded', timestamp: new Date().toISOString(), predictions };
  render(latest); history.unshift(latest); history.splice(8); renderHistory();
  $('wave-state').textContent = 'تحلیل کامل شد';
  status('تحلیل کامل شد. قطعه را پخش کنید یا صدای دیگری را امتحان کنید.');
}
function render(result) {
  $('empty-result').hidden = true; $('results').hidden = false;
  const top = result.predictions[0]; $('top-label').textContent = top.labelFa;
  $('result-note').textContent = top.score < .2 ? 'اطمینان مدل کم است. صدایی واضح‌تر یا طولانی‌تر را امتحان کنید.' : 'این دسته در کل قطعه بالاترین امتیاز را دارد.';
  $('scores').replaceChildren();
  for (const prediction of result.predictions) {
    const row = document.createElement('div'); row.className = 'score';
    const heading = document.createElement('div'); heading.className = 'score-label';
    const label = document.createElement('span'); label.textContent = prediction.labelFa;
    const score = document.createElement('span'); score.textContent = percent.format(prediction.score);
    heading.append(label, score);
    const bar = document.createElement('div'); bar.className = 'bar';
    const fill = document.createElement('div'); fill.style.width = `${Math.max(0, Math.min(100, prediction.score * 100))}%`;
    bar.append(fill); row.append(heading, bar); $('scores').append(row);
  }
  $('clip-meta').textContent = `${decimal.format(result.analyzedSeconds)} ثانیه تحلیل شد · تک‌کاناله، ۱۶ کیلوهرتز`;
}
function renderHistory() {
  $('history').replaceChildren(); $('history-empty').hidden = history.length > 0; $('clear').disabled = !history.length;
  for (const result of history) {
    const li = document.createElement('li'); const title = document.createElement('strong'); title.textContent = result.predictions[0].labelFa;
    const name = document.createElement('span'); name.dir = 'auto'; name.textContent = result.source;
    const score = document.createElement('small'); score.textContent = `${percent.format(result.predictions[0].score)} · ${decimal.format(result.analyzedSeconds)} ثانیه`;
    li.append(title, name, score); $('history').append(li);
  }
}
function fail(error) {
  const messages = { NotAllowedError: 'دسترسی به میکروفون رد شد. در تنظیمات مرورگر اجازهٔ دسترسی بدهید یا فایلی بارگذاری کنید.', NotFoundError: 'میکروفونی پیدا نشد. یک میکروفون وصل کنید یا نمونهٔ گفتار را امتحان کنید.', NotReadableError: 'میکروفون در دسترس نیست. برنامه‌های دیگر ضبط صدا را ببندید و دوباره امتحان کنید.', EncodingError: 'مرورگر نتوانست این قالب صوتی را بخواند. یک فایل WAV یا MP3 امتحان کنید.' };
  const message = error instanceof UserFacingError ? error.message : messages[error.name];
  if (!message) console.error(error);
  status(message || 'خطایی رخ داد. لطفاً دوباره امتحان کنید.', true);
  $('wave-state').textContent = 'آمادهٔ تلاش دوباره';
}
async function fromFile(file, name = file.name) {
  if (busy || !file) return;
  if (file.size > 20 * 1024 * 1024) { status('فایلی با حجم حداکثر ۲۰ مگابایت انتخاب کنید.', true); return; }
  lock(true); $('player').pause(); let context;
  try {
    status('در حال خواندن فایل صوتی…');
    context = new AudioContext();
    const decoded = await context.decodeAudioData(await file.arrayBuffer());
    if (!decoded.length) throw new UserFacingError('این فایل دادهٔ صوتی ندارد.');
    const samples = mono(decoded);
    player(wav(samples, decoded.sampleRate));
    $('timer').textContent = `قطعهٔ ${decimal.format(samples.length / decoded.sampleRate)} ثانیه‌ای`;
    await analyze(samples, decoded.sampleRate, name);
  } catch (error) { fail(error); }
  finally { if (context && context.state !== 'closed') await context.close(); lock(false); $('upload').value = ''; }
}
$('upload').addEventListener('change', event => fromFile(event.target.files[0]));
for (const type of ['dragenter', 'dragover']) $('dropzone').addEventListener(type, event => { event.preventDefault(); if (!busy) $('dropzone').classList.add('dragging'); });
for (const type of ['dragleave', 'drop']) $('dropzone').addEventListener(type, event => { event.preventDefault(); $('dropzone').classList.remove('dragging'); });
$('dropzone').addEventListener('drop', event => fromFile(event.dataTransfer.files[0]));
$('sample').addEventListener('click', async () => {
  if (busy) return;
  lock(true); status('در حال باز کردن نمونهٔ گفتار…');
  try {
    const response = await fetch('./samples/hello.wav');
    if (!response.ok) throw new UserFacingError('نمونه بارگیری نشد. صفحه را دوباره باز کنید و امتحان کنید.');
    const blob = await response.blob(); lock(false); await fromFile(blob, 'نمونهٔ گفتار مصنوعی');
  } catch (error) { fail(error); lock(false); }
});
async function cleanup(session) {
  if (!session) return;
  clearTimeout(session.timeout); clearInterval(session.interval);
  session.stream?.getTracks().forEach(track => track.stop());
  if (session.capture) { session.capture.port.onmessage = null; session.capture.disconnect(); }
  if (session.context.state !== 'closed') await session.context.close();
}
async function cancel() {
  const session = active; active = undefined;
  await cleanup(session); $('cancel').hidden = true; lock(false);
  $('wave-state').textContent = 'آمادهٔ دریافت صدا'; status('ضبط لغو شد. هر وقت آماده بودید دوباره امتحان کنید.');
}
async function finish(session) {
  if (active !== session) return;
  active = undefined; $('cancel').hidden = true;
  const rate = session.context.sampleRate;
  const length = Math.min(session.chunks.reduce((sum, chunk) => sum + chunk.length, 0), rate * 6);
  const samples = new Float32Array(length); let offset = 0;
  for (const chunk of session.chunks) { const count = Math.min(chunk.length, length - offset); samples.set(chunk.subarray(0, count), offset); offset += count; }
  await cleanup(session);
  try {
    if (samples.length < rate / 4) throw new UserFacingError('صدای قابل استفاده‌ای ضبط نشد. میکروفون را بررسی کنید و دوباره امتحان کنید.');
    player(wav(samples, rate)); await analyze(samples, rate, 'ضبط با میکروفون');
  } catch (error) { fail(error); } finally { lock(false); }
}
$('record').addEventListener('click', async () => {
  if (busy) return;
  if (!navigator.mediaDevices?.getUserMedia) { status('برای ضبط صدا به مرورگر سازگار و نشانی HTTPS یا localhost نیاز دارید. می‌توانید فایل صوتی بارگذاری کنید.', true); return; }
  lock(true); $('player').pause();
  let session;
  try {
    const context = new AudioContext(); session = { context, chunks: [] }; active = session;
    $('cancel').hidden = false; status('وقتی مرورگر درخواست کرد، اجازهٔ دسترسی به میکروفون بدهید.');
    await context.resume();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (active !== session) { stream.getTracks().forEach(track => track.stop()); return; }
    session.stream = stream;
    await context.audioWorklet.addModule('./capture.mjs');
    if (active !== session) return;
    const capture = new AudioWorkletNode(context, 'capture'); session.capture = capture;
    const mute = context.createGain(); mute.gain.value = 0;
    context.createMediaStreamSource(stream).connect(capture).connect(mute).connect(context.destination);
    capture.port.onmessage = ({ data }) => { if (active === session) { session.chunks.push(data); draw(data); } };
    $('wave-state').textContent = '● در حال ضبط'; status('ضبط ۶ ثانیه طول می‌کشد. نزدیک میکروفون صدایی ایجاد کنید.');
    const started = performance.now();
    const clock = document.createElement('bdi');
    clock.dir = 'ltr';
    const updateClock = () => {
      const elapsed = Math.min(6, Math.floor((performance.now() - started) / 1000));
      clock.textContent = `۰۰:${twoDigits.format(elapsed)} / ۰۰:۰۶`;
    };
    $('timer').replaceChildren(clock);
    updateClock();
    session.interval = setInterval(updateClock, 100);
    session.timeout = setTimeout(() => finish(session), 6000);
  } catch (error) {
    if (session && active !== session) return;
    active = undefined; await cleanup(session); $('cancel').hidden = true; fail(error); lock(false);
  }
});
$('cancel').addEventListener('click', cancel);
$('clear').addEventListener('click', () => { history.length = 0; renderHistory(); });
$('export').addEventListener('click', () => {
  if (!latest) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(latest, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'نتیجه-آزمایشگاه-صدا.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
window.addEventListener('pagehide', () => { const session = active; active = undefined; void cleanup(session); if (playbackURL) URL.revokeObjectURL(playbackURL); });
document.addEventListener('visibilitychange', () => { if (document.hidden && active) void cancel(); });
