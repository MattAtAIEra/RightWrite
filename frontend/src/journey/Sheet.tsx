/**
 * 需要時才打開的面板（設定、自訂範圍、交卷前的確認）。
 * 用瀏覽器原生 <dialog> 的 showModal()：Esc 關閉、焦點留在面板裡、背後不能點，都由瀏覽器處理。
 * 手機上從下面出現，平板和桌機在畫面中間。做法和成語數獨的 Sheet.tsx 一樣，樣式各自一份。
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./Icons";

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

export default function Sheet({ open, title, onClose, children, footer }: Props) {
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
      className="rw-sheet"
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
        <div className="rw-sheet-body">
          <header className="rw-sheet-head">
            <h2>{title}</h2>
            <button type="button" className="rw-icon-btn" aria-label="關閉" onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
          <div className="rw-sheet-scroll">{children}</div>
          {footer && <footer className="rw-sheet-foot">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}
