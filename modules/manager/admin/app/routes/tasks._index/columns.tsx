"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ArrowUpDown } from "lucide-react";
import type { ManagerTaskRecord } from "../../../../dist";
import { Link, useFetcher, useNavigate } from "@remix-run/react";
import { formatReward, sliceBoth } from "@/app/lib/utils";
import type { action as cancelAction } from "../tasks.$id/route";

// Short versions of the detail page's messages, to fit in a table cell. A
// cancelled task leaves the active list on the next reload, so only the
// outcomes that keep the row around need a message.
const shortCancelMessages: Record<string, string> = {
  assigned: "Held by a worker, cancels once released",
  submitted: "Already submitted",
  not_found: "Not found",
};

const CancelCell = ({ task }: { task: ManagerTaskRecord }) => {
  const fetcher = useFetcher<typeof cancelAction>();
  const lastEvent = task.events[task.events.length - 1];

  if (lastEvent.type === "submission") return null;

  const message = fetcher.data && shortCancelMessages[fetcher.data.outcome];

  return (
    <div className="flex items-center gap-2">
      <fetcher.Form
        method="post"
        action={`/tasks/${task.state.id}`}
        onSubmit={(event) => {
          if (
            !window.confirm(
              "Cancel this task? It will not be offered to workers again.",
            )
          ) {
            event.preventDefault();
          }
        }}
      >
        <Button
          type="submit"
          variant="destructive"
          size="sm"
          disabled={fetcher.state !== "idle"}
        >
          Cancel
        </Button>
      </fetcher.Form>
      {message && (
        <span className="text-xs text-muted-foreground">{message}</span>
      )}
    </div>
  );
};

export const columns: ColumnDef<ManagerTaskRecord>[] = [
  {
    accessorKey: "state.id",
    header: "ID",
    cell: ({ row }) => {
      const taskId = row.original.state.id;
      return (
        <Link
          to={`/tasks/${taskId}`}
          className="text-blue-500 hover:text-blue-700"
        >
          {sliceBoth(taskId)}
        </Link>
      );
    },
  },
  {
    header: "status",
    cell: ({ row }) => {
      const lastEvent = row.original.events.slice(-1)[0];

      switch (lastEvent.type) {
        case "create":
          return (
            <Badge variant="outline" className="text-muted-foreground px-1.5">
              Pending
            </Badge>
          );
        case "assign":
        case "accept":
          return (
            <Badge variant="outline" className="bg-yellow-400">
              {lastEvent.type}
            </Badge>
          );
        default:
          return (
            <Badge variant="outline" className="text-green-300">
              {lastEvent.type}
            </Badge>
          );
      }
    },
  },
  {
    accessorKey: "state.title",
    header: "Title",
  },
  {
    accessorKey: "state.reward",
    header: ({ column }) => {
      return (
        <Button
          variant="ghost"
          onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
        >
          Reward
          <ArrowUpDown className="ml-2 h-4 w-4" />
        </Button>
      );
    },
    cell: ({ row }) => {
      return formatReward(BigInt(row.original.state.reward));
    },
  },
  {
    accessorKey: "state.timeLimitSeconds",
    header: "Time Limit (ms)",
  },
  {
    accessorKey: "state.templateId",
    header: "Template ID",
    cell: ({ row }) => {
      return sliceBoth(row.original.state.templateId);
    },
  },
  {
    id: "actions",
    header: "",
    cell: ({ row }) => <CancelCell task={row.original} />,
  },
];
