"""產生單音音檔：audio/kana.wav 和索引 js/clips.js。只有要換聲音時才需要執行。

先啟動 VOICEVOX（預設 http://127.0.0.1:50021），再執行：
    python tools/make_audio.py --speaker 16 --credit "VOICEVOX:九州そら"

所有單音的母音會調成相同響度（ITU-R BS.1770 的 K 加權），再接成一個檔案。
"""
import argparse
import array
import concurrent.futures
import io
import json
import math
import pathlib
import urllib.parse
import urllib.request
import wave

ROOT = pathlib.Path(__file__).resolve().parent.parent
RATE = 24000
GAP = 0.05        # 單音之間的空白（秒）
VOWEL = 0.22      # 母音長度（秒，調整語速前）；引擎預測的長度忽長忽短，有些會聽不清楚
MAX_CONSONANT = 0.14  # 子音最長（秒），否則「シュ」的氣音會拖太久
CONSONANT = -2    # 子音最多比母音大多少（dB），否則「シ」這類音的氣音會太搶耳
PEAK = 10 ** (-1 / 20)  # 最大振幅 -1 dBFS，避免破音
KANA = (
    'ア イ ウ エ オ カ キ ク ケ コ サ シ ス セ ソ タ チ ツ テ ト ナ ニ ヌ ネ ノ ハ ヒ フ ヘ ホ '
    'マ ミ ム メ モ ヤ ユ ヨ ラ リ ル レ ロ ワ ン '
    'ガ ギ グ ゲ ゴ ザ ジ ズ ゼ ゾ ダ デ ド バ ビ ブ ベ ボ パ ピ プ ペ ポ '
    + ' '.join(k + y for k in 'キシチニヒミリギジビピ' for y in 'ャュョ')
).split()


def post(url, params, body=None):
    req = urllib.request.Request(f'{url}?{urllib.parse.urlencode(params)}', data=body or b'',
                                 headers={'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def synth(engine, kana, speaker, speed):
    """傳回聲音，以及母音開始的位置。"""
    q = json.loads(post(f'{engine}/audio_query', {'text': kana, 'speaker': speaker}))
    moras = [m for p in q['accent_phrases'] for m in p['moras']]
    if [m['text'] for m in moras] != [kana]:
        raise SystemExit(f'{kana} 被唸成 {[m["text"] for m in moras]}')
    moras[0]['vowel_length'] = VOWEL
    consonant = min(moras[0]['consonant_length'] or 0, MAX_CONSONANT)
    if consonant:
        moras[0]['consonant_length'] = consonant
    vowel = int((q['prePhonemeLength'] + consonant) / speed * RATE)
    q.update(speedScale=speed, outputSamplingRate=RATE, outputStereo=False)
    with wave.open(io.BytesIO(post(f'{engine}/synthesis', {'speaker': speaker}, json.dumps(q).encode()))) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (RATE, 1, 2)
        return [s / 32768 for s in array.array('h', w.readframes(w.getnframes()))], vowel


def biquad(x, b, a):
    y, x1, x2, y1, y2 = [], 0.0, 0.0, 0.0, 0.0
    for v in x:
        o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2
        x1, x2, y1, y2 = v, x1, o, y1
        y.append(o)
    return y


def k_weight(x):
    k = math.tan(math.pi * 1681.974450955533 / RATE)
    q, vh = 0.7071752369554196, 10 ** (3.999843853973347 / 20)
    vb, d = vh ** 0.4996667741545416, 1 + k / q + k * k
    x = biquad(x, [(vh + vb * k / q + k * k) / d, 2 * (k * k - vh) / d, (vh - vb * k / q + k * k) / d],
               [2 * (k * k - 1) / d, (1 - k / q + k * k) / d])
    k = math.tan(math.pi * 38.13547087602444 / RATE)
    q = 0.5003270373238773
    d = 1 + k / q + k * k
    return biquad(x, [1, -2, 1], [2 * (k * k - 1) / d, (1 - k / q + k * k) / d])


def frames(x, sec):
    n = int(RATE * sec)
    return [sum(v * v for v in x[i:i + n]) / n for i in range(0, max(1, len(x) - n + 1), n // 2)]


def loudness(x):
    """有聲部分的平均響度（dB）。太小聲的頭尾不列入，才不會受單音長短影響。"""
    f = frames(k_weight(x), 0.02)
    f = [v for v in f if v > max(f) * 10 ** (-1.5)]
    return 10 * math.log10(sum(f) / len(f))


def level(x, vowel):
    """調整子音和母音的比例，讓母音響度為 0 dB，再切掉頭尾的空白。"""
    db = loudness(x[vowel:])
    gain_v = 10 ** (-db / 20)
    gain_c = gain_v
    head = x[:vowel]
    if len(head) > RATE * 0.02 and any(head):
        gain_c = min(gain_v, 10 ** ((CONSONANT - loudness(head)) / 20))
    ramp = int(RATE * 0.015)
    x = [v * (gain_c + (gain_v - gain_c) * min(1, max(0, (i - vowel + ramp) / ramp))) for i, v in enumerate(x)]

    f = frames(x, 0.01)
    loud = [i for i, v in enumerate(f) if v > max(f) * 10 ** (-4.5)]
    step = int(RATE * 0.01) // 2
    x = x[max(0, loud[0] * step - int(RATE * 0.015)):loud[-1] * step + int(RATE * 0.04)]
    fade_in, fade_out = int(RATE * 0.004), int(RATE * 0.03)
    for i in range(fade_in):
        x[i] *= i / fade_in
    for i in range(fade_out):
        x[-1 - i] *= i / fade_out
    return x, db


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--engine', default='http://127.0.0.1:50021')
    p.add_argument('--speaker', type=int, required=True)
    p.add_argument('--credit', required=True)
    p.add_argument('--speed', type=float, default=0.85)
    p.add_argument('--out', type=pathlib.Path, default=ROOT)
    a = p.parse_args()

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        done = list(pool.map(lambda k: level(*synth(a.engine, k, a.speaker, a.speed)), KANA))
    clips = {k: x for k, (x, _) in zip(KANA, done)}
    before = [db for _, db in done]
    # 全部用同一個音量，取不會破音的最大值
    gain = min(PEAK / max(map(abs, x)) for x in clips.values())

    pcm, index = array.array('h', [0] * int(RATE * GAP)), {}
    for k, x in clips.items():
        index[k] = [round(len(pcm) / RATE, 5), round(len(x) / RATE, 5)]
        pcm.extend(round(v * gain * 32767) for v in x)
        pcm.extend([0] * int(RATE * GAP))

    (a.out / 'audio').mkdir(parents=True, exist_ok=True)
    (a.out / 'js').mkdir(parents=True, exist_ok=True)
    with wave.open(str(a.out / 'audio/kana.wav'), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())
    body = ',\n'.join(f"  {k}: {json.dumps(v)}" for k, v in index.items())
    (a.out / 'js/clips.js').write_text(
        '// 由 tools/make_audio.py 產生，不要手動修改。值是 [開始秒數, 長度秒數]。\n'
        f"export const CLIPS_URL = 'audio/kana.wav';\nexport const CLIPS_RATE = {RATE};\n"
        f"export const VOICE_CREDIT = '{a.credit}';\nexport const CLIPS = {{\n{body},\n}};\n",
        encoding='utf-8', newline='\n')
    spread = max(before) - min(before)
    print(f'{len(clips)} 個單音，{len(pcm) / RATE:.1f} 秒；調整前最大差 {spread:.1f} dB，目標 {20 * math.log10(gain):.1f} dB')


if __name__ == '__main__':
    main()
