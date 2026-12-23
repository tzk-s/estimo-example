// 複数の API で使う入力の形。
import { z } from "zod";

// URL の中の ID。形式が違うものは 400 にし、DB には問い合わせない。
export const uuidSchema = z.uuid("ID の形式が正しくありません。");
