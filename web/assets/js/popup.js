// 弹出层定位（M4-T10，design §2.4.8）：菜单下拉与附件右键菜单共用这一套收敛逻辑，
// 不各写一份。坐标一律 clamp 到窗口内（留 8px 边距），底部放不下就翻到上方。
/**
 * 把一个 fixed 定位的弹出层摆到锚点附近。
 * @param {{left: number, top: number, bottom: number, right?: number}} rect 锚点矩形或鼠标坐标
 * @param {HTMLElement} popup 已显示（hidden=false）的弹出层
 * @param {number} [gap] 与锚点的间距
 */
export function placePopup(rect, popup, gap = 2) {
  const box = popup.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.min(rect.left, vw - box.width - 8);
  const below = rect.bottom + gap;
  const above = rect.top - box.height - gap;
  const fitsBelow = below + box.height <= vh - 8;
  const top = fitsBelow ? below : Math.max(8, above);
  popup.style.left = `${Math.max(8, left)}px`;
  popup.style.top = `${Math.min(top, Math.max(8, vh - box.height - 8))}px`;
}