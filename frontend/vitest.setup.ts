import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";

// Node 25 以後自己有一個全域的 localStorage，啟動時沒給 --localstorage-file 就是 undefined，
// 而且會蓋掉 jsdom 的那一個，測試裡一呼叫 localStorage.clear() 就丟 TypeError。
// 這裡改回 jsdom 的 localStorage（vitest 的 jsdom 環境把 JSDOM 物件放在 globalThis.jsdom）。
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (dom && typeof globalThis.localStorage === "undefined") {
  Object.defineProperty(globalThis, "localStorage", { value: dom.window.localStorage, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: dom.window.sessionStorage, configurable: true });
}
