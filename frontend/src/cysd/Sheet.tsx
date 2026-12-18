/**
 * 需要時才打開的面板（怎麼玩、提示、答案卡）：用瀏覽器原生的 <dialog> 的 showModal()，
 * 所以 Esc 關閉、焦點留在面板裡、背後的盤面不能點，都由瀏覽器處理。
 * 手機上從下面滑上來（bottom sheet），平板和桌機在畫面中間。
 * 面板蓋在盤面上面，不會卸載遊戲畫面，所以填到一半的盤面不會不見。
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icons";

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** 面板最下面固定的按鈕列 */
  footer?: ReactNode;
  wide?: boolean;
}

export default function Sheet({ open, title, onClose, children, footer, wide }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={`cz-sheet-dialog${wide ? " wide" : ""}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault(); // Esc：交給 React 的狀態關閉，兩邊才不會不同步
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // 點面板外面的暗色背景
      }}
    >
      {open && (
        <div className="cz-sheet-body">
          <header className="cz-sheet-head">
            <h2>{title}</h2>
            <button type="button" className="cz-icon-btn" aria-label="關閉" onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
          <div className="cz-sheet-scroll">{children}</div>
          {footer && <footer className="cz-sheet-foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
