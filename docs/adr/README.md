# ADR（設計判断の記録）

| 番号 | 判断 |
|---|---|
| [0001](0001-separate-budget-estimate-actual.md) | 予算・見積もり・実績を別々に保存し、予算と見積もりは追記だけの履歴にする |
| [0002](0002-authorization-in-usecases.md) | 認可は業務処理の中だけで判定し、`ActorContext` を外から作れないようにする |
| [0003](0003-db-roles-and-rls.md) | DB のロールを分け、RLS は Data API の遮断に使う（組織の分離はアプリで行う） |
| [0004](0004-single-write-path-hono.md) | 書き込みの経路を Hono の API に 1 本化し、Server Actions を使わない |
| [0005](0005-hosting-amplify-supabase.md) | AWS Amplify と Supabase で常設公開し、ECS は短期の検証にする |
| [0006](0006-server-side-timer.md) | タイマーをサーバーに保存し、停止の判定を純粋関数にする |

書き方：背景・決定・検討した選択肢・結果（よい点と悪い点）・見直す条件。
