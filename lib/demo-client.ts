// 画面（ブラウザ）側のデモの状態。帯（components/demo/demo-banner.tsx）に埋め込んだ値を読む。
// 書き込みのリクエストに、表示したときの世代番号と人物を付ける（サーバーの照合は server/api/demo-guard.ts）。
// 世代番号と人物は、古い画面からの書き込みを見つけるためだけに使う。認可には使わない。

export type DemoPageState = { generation: string; persona: string };

const BANNER_SELECTOR = "[data-demo-generation]";
const CHANNEL_NAME = "estimate-tracker-demo";

export const readDemoPageState = (): DemoPageState | null => {
  if (typeof document === "undefined") {
    return null;
  }
  const banner = document.querySelector<HTMLElement>(BANNER_SELECTOR);
  const generation = banner?.dataset.demoGeneration;
  const persona = banner?.dataset.demoPersona;
  return generation && persona ? { generation, persona } : null;
};

// デモでなければ空。ヘッダーの名前は server/api/demo-guard.ts と同じ。
export const demoRequestHeaders = (): Record<string, string> => {
  const state = readDemoPageState();
  return state ? { "x-demo-generation": state.generation, "x-demo-persona": state.persona } : {};
};

// サーバーが「画面が古い」と答えたエラー。
export const isDemoStaleError = (code: string): boolean => code === "DEMO_RESET" || code === "DEMO_PERSONA_CHANGED";

// 別のタブに、人物の切り替えやリセットがあったことを知らせる。BroadcastChannel がない環境では何もしない。
export const notifyDemoChanged = (): void => {
  if (typeof BroadcastChannel === "undefined") {
    return;
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.postMessage("changed");
  channel.close();
};

export const listenDemoChanged = (onChanged: () => void): (() => void) => {
  if (typeof BroadcastChannel === "undefined") {
    return () => {};
  }
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = () => onChanged();
  return () => channel.close();
};
