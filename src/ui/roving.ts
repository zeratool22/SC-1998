/**
 * 묶음 버튼(탭 · 선택 단추)의 키보드 조작: 묶음에서 고른 버튼 하나만 Tab 으로 들어오고, 안에서는 화살표로 옮기며 고릅니다.
 * 화살표가 건반 단축키(옥타브·세기)로 번지지 않게 여기서 멈춥니다.
 */
export function bindRoving(group: HTMLElement): void {
  group.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const items = [...group.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.hidden && !b.disabled);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const next = items[(i + step + items.length) % items.length];
    next.focus();
    next.click();
  });
}

/** 고른 버튼 표시 — 모양(is-active)과 화면 낭독기용 상태를 함께 바꿉니다 */
export function markChosen(group: HTMLElement, chosen: (b: HTMLButtonElement) => boolean, aria: 'aria-checked' | 'aria-selected' = 'aria-checked'): void {
  for (const b of group.querySelectorAll<HTMLButtonElement>('button')) {
    const on = chosen(b);
    b.classList.toggle('is-active', on);
    b.setAttribute(aria, String(on));
    b.tabIndex = on ? 0 : -1;
  }
}
