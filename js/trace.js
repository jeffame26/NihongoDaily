// 練習格：平常顯示假名，切到描寫模式時字變淡，可以用手指描。
export function mountPad(root) {
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  let strokes = [];
  let current = null;

  function draw() {
    const w = canvas.clientWidth;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(w * dpr);
    }
    ctx.setTransform(dpr * w, 0, 0, dpr * w, 0, 0); // 座標用 0–1，轉向或縮放後筆跡仍對得上
    ctx.clearRect(0, 0, 1, 1);
    ctx.strokeStyle = getComputedStyle(canvas).color;
    ctx.lineWidth = 0.045;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      ctx.beginPath();
      ctx.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) ctx.lineTo(s[0][0] + 0.001, s[0][1]);
      for (const p of s) ctx.lineTo(p[0], p[1]);
      ctx.stroke();
    }
  }

  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (!root.classList.contains('tracing') || current) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch { /* 部分瀏覽器不支援，仍可描寫 */ }
    current = { id: e.pointerId, pts: [point(e)] };
    strokes.push(current.pts);
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current || e.pointerId !== current.id) return;
    current.pts.push(point(e));
    draw();
  });
  const end = (e) => {
    if (current && e.pointerId === current.id) current = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  return {
    toggle() {
      strokes = [];
      const on = root.classList.toggle('tracing');
      draw();
      return on;
    },
    undo() {
      strokes.pop();
      draw();
    },
    clear() {
      strokes = [];
      draw();
    },
  };
}
