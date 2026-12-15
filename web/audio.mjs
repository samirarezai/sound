export const RATE = 16000;
export const WINDOW = 15600;
export function mono(buffer, seconds = 10) {
  const length = Math.min(buffer.length, Math.floor(buffer.sampleRate * seconds));
  const output = new Float32Array(length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const input = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) output[i] += input[i] / buffer.numberOfChannels;
  }
  return output;
}
export function windows(samples) {
  const output = [];
  for (let start = 0; start < samples.length; start += WINDOW) {
    const chunk = new Float32Array(WINDOW);
    chunk.set(samples.subarray(start, start + WINDOW));
    output.push(chunk);
  }
  return output;
}
export function rank(frames) {
  const totals = new Map();
  for (const frame of frames) {
    for (const result of frame) {
      for (const classification of result.classifications ?? []) {
        for (const category of classification.categories ?? []) {
          const name = category.categoryName || category.displayName || 'Unknown';
          totals.set(name, (totals.get(name) ?? 0) + category.score);
        }
      }
    }
  }
  return [...totals].map(([label, sum]) => ({ label, score: sum / frames.length }))
    .sort((a, b) => b.score - a.score).slice(0, 5);
}
export function wav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const string = (offset, text) => [...text].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  string(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true); string(8, 'WAVE');
  string(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, 1, true); view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  string(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, i) => { const clamped = Math.max(-1, Math.min(1, value)); view.setInt16(44 + i * 2, clamped * (clamped < 0 ? 32768 : 32767), true); });
  return new Blob([buffer], { type: 'audio/wav' });
}
