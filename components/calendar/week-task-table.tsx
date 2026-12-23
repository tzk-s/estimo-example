// 週の実績を作業単位ごとにまとめ、自分の見積もりと実績の合計から、見積もりの残りを出す。
// 動いているタイマーの分は含めない（画面の上のタイマーの表示で、経過時間を含めた残りを出している）。
import Link from "next/link";
import { Badge, cellClass, headCellClass, numberCellClass, tableClass } from "@/components/ui";
import { formatMinutes } from "@/lib/duration";
import type { WeekTaskSummary } from "@/server/views/week";

export function WeekTaskTable({ tasks }: { tasks: WeekTaskSummary[] }) {
  if (tasks.length === 0) {
    return <p className="text-sm">この週の実績はまだありません。</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className={`${tableClass} min-w-[36rem]`}>
        <thead>
          <tr>
            <th className={headCellClass}>作業単位</th>
            <th className={`${headCellClass} text-right`}>この週の実績</th>
            <th className={`${headCellClass} text-right`}>自分の実績の合計</th>
            <th className={`${headCellClass} text-right`}>自分の見積もり</th>
            <th className={`${headCellClass} text-right`}>見積もりの残り</th>
          </tr>
        </thead>
        <tbody>
          {tasks.map((task) => {
            const remaining = task.estimateMinutes === null ? null : task.estimateMinutes - task.totalActualMinutes;
            return (
              <tr key={task.taskId}>
                <td className={cellClass}>
                  <Link href={`/tasks/${task.taskId}`} className="font-semibold text-primary underline-offset-2 hover:underline">
                    {task.taskTitle}
                  </Link>
                  <span className="block text-xs text-muted">{task.projectName}</span>
                </td>
                <td className={numberCellClass}>{formatMinutes(task.weekMinutes)}</td>
                <td className={numberCellClass}>{formatMinutes(task.totalActualMinutes)}</td>
                <td className={numberCellClass}>{task.estimateMinutes === null ? "未入力" : formatMinutes(task.estimateMinutes)}</td>
                <td className={numberCellClass}>
                  {remaining === null ? (
                    "—"
                  ) : remaining < 0 ? (
                    <Badge tone="attention">超過 +{formatMinutes(-remaining)}</Badge>
                  ) : (
                    formatMinutes(remaining)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
