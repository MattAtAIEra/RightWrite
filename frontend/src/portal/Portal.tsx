import { useEffect } from "react";
import "./portal.css";

/**
 * 入口橫幅，整張是一個連結。
 * - 桌機（641px 以上）：一張 3.64:1 的插畫，標題、說明、標籤和「進入」按鈕都畫在圖裡；下面的 HTML 文字只給螢幕閱讀器。
 * - 手機（640px 以下）：<picture> 換成只有人物的 5:4 插圖，同樣的文字改用 HTML 排在圖下方，字夠大、看得清楚。
 * 圖由 scripts/build_portal_banners.py 產生（<名稱>-1672／-836／-mobile.webp）。三個檔都在才顯示這個入口：
 * 成語數獨的橫幅要先用 scripts/gen_portal_banner.py 畫好，還沒畫之前首頁只有前兩個入口。
 * 下面的文字要和圖裡畫的一致；成語數獨的文字也寫在 gen_portal_banner.py 的 TEXTS。
 */
interface AppBanner {
  name: "rightwrite" | "yzqj" | "cysd";
  href: string;
  title: string;
  subtitle: string;
  desc: string;
  tags: string[];
  tone: "coral" | "teal" | "gold";
}

const APPS: AppBanner[] = [
  {
    name: "rightwrite",
    href: "/rightwrite",
    title: "改錯字神器",
    subtitle: "單人練習",
    desc: "依照課本進度生成文章，把藏在句子裡的錯字找出來，再用手寫改正。",
    tags: ["康軒・翰林", "課文生字", "手寫辨識"],
    tone: "coral",
  },
  {
    name: "yzqj",
    href: "/yzqj",
    title: "一字千金",
    subtitle: "多人競賽",
    desc: "掃 QR Code 加入賽局，書法成語裡藏著一個錯字，20 秒內寫出正確的字，比正確率與速度！",
    tags: ["最多 10 人", "即時筆跡轉播", "成語"],
    tone: "teal",
  },
  {
    name: "cysd",
    href: "/cysd",
    title: "成語數獨",
    subtitle: "單人闖關",
    desc: "像填字遊戲一樣，把成語填進交叉的格子，答對就看情境圖、聽朗讀！",
    tags: ["一到六年級", "看圖聽朗讀", "大人也能玩"],
    tone: "gold",
  },
];

// 手機版插圖的比例（build_portal_banners.py 的 MOBILE_RATIO）；只用來在圖載入前先留好高度
const MOBILE_W = 500;
const MOBILE_H = 400;

const BANNER_FILES = import.meta.glob<string>("./banners/*.webp", { eager: true, import: "default" });

function bannerImages(name: AppBanner["name"]) {
  const file = (suffix: string) => BANNER_FILES[`./banners/${name}-${suffix}.webp`];
  const large = file("1672");
  const small = file("836");
  const mobile = file("mobile");
  return large && small && mobile ? { large, small, mobile } : null;
}

const BANNERS = APPS.flatMap((app) => {
  const images = bannerImages(app.name);
  return images ? [{ ...app, images }] : [];
});

const FLOATING = ["字", "詞", "語", "文", "書", "學", "讀", "寫"];

export default function Portal() {
  useEffect(() => {
    document.title = "國語學習樂園";
  }, []);

  return (
    <div className="portal">
      <div className="portal-float" aria-hidden="true">
        {FLOATING.map((ch, i) => (
          <span key={ch} style={{ left: `${8 + i * 12}%`, animationDelay: `${i * 0.9}s`, animationDuration: `${9 + (i % 3) * 2}s` }}>
            {ch}
          </span>
        ))}
      </div>

      <header className="portal-hero">
        <BookIllustration />
        <h1>國語學習樂園</h1>
        <p className="portal-tagline">把國語課變成一場好玩的冒險：找錯字、寫好字、比一比。</p>
      </header>

      <main className="portal-banners">
        {BANNERS.map((app, i) => (
          <a key={app.href} href={app.href} className={`portal-banner tone-${app.tone}`} style={{ animationDelay: `${0.15 + i * 0.12}s` }}>
            <picture>
              <source media="(max-width: 640px)" srcSet={app.images.mobile} width={MOBILE_W} height={MOBILE_H} />
              <img
                src={app.images.large}
                srcSet={`${app.images.small} 836w, ${app.images.large} 1672w`}
                sizes="(max-width: 1040px) calc(100vw - 32px), 1008px"
                width={1672}
                height={459}
                alt=""
                decoding="async"
              />
            </picture>
            <div className="portal-banner-body">
              <div className="portal-banner-head">
                <h2 className="portal-banner-title">{app.title}</h2>
                <span className="portal-banner-tag">{app.subtitle}</span>
              </div>
              <p className="portal-banner-desc">{app.desc}</p>
              <ul className="portal-banner-tags">
                {app.tags.map((tag) => (
                  <li key={tag}>{tag}</li>
                ))}
              </ul>
              <span className="portal-banner-go">
                進入<span aria-hidden="true"> →</span>
              </span>
            </div>
          </a>
        ))}
      </main>

      <footer className="portal-foot">
        <span>適合國小中年級 · 支援平板手寫</span>
      </footer>
    </div>
  );
}

function BookIllustration() {
  return (
    <svg className="portal-book" viewBox="0 0 220 150" width="220" height="150" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="110" cy="138" rx="90" ry="8" fill="#2d3436" opacity="0.08" />
      <path d="M20 40 Q65 25 110 42 L110 125 Q65 108 20 123 Z" fill="#fff" stroke="#ff6b6b" strokeWidth="4" strokeLinejoin="round" />
      <path d="M200 40 Q155 25 110 42 L110 125 Q155 108 200 123 Z" fill="#fff" stroke="#4ecdc4" strokeWidth="4" strokeLinejoin="round" />
      <g stroke="#dfe6e9" strokeWidth="3" strokeLinecap="round">
        <path d="M38 60 q30 -8 60 2" /><path d="M38 78 q30 -8 60 2" /><path d="M38 96 q30 -8 44 0" />
        <path d="M122 62 q30 -10 60 -2" /><path d="M122 80 q30 -10 60 -2" /><path d="M122 98 q30 -10 44 -4" />
      </g>
      <text x="150" y="98" fontFamily="'ZCOOL KuaiLe', 'LXGW WenKai TC'" fontSize="30" fill="#ff6b6b" transform="rotate(-6 150 98)">字</text>
      <g className="portal-star" transform="translate(28 18)">
        <path d="M10 0 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1z" fill="#ffe66d" />
      </g>
      <g className="portal-star slow" transform="translate(180 10)">
        <path d="M10 0 l3 7 7 1 -5 5 1 7 -6 -3 -6 3 1 -7 -5 -5 7 -1z" fill="#ffa94d" />
      </g>
      <circle cx="110" cy="30" r="5" fill="#4ecdc4" />
    </svg>
  );
}
