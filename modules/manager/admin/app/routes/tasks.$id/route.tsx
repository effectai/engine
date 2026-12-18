import { JSONTreeViewer } from "@/app/components/json-tree-viewer";
import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
} from "@remix-run/react";

export async function loader({ context, params }: LoaderFunctionArgs) {
  const id = params.id;

  if (!id) {
    throw new Response("Task ID is required", { status: 400 });
  }

  // Cancelled and paid-out tasks move from the active index to the completed
  // one, so look there too or the page breaks right after a cancel.
  const active = await context.taskManager
    .getTask({ taskId: id })
    .catch(() => null);
  const task =
    active ??
    (await context.taskManager
      .getTask({ taskId: id, index: "completed" })
      .catch(() => null));

  if (!task) {
    throw new Response("Task not found", { status: 404 });
  }

  const lastEvent = task.events[task.events.length - 1];
  const status = active
    ? lastEvent.type
    : task.events.some((event) => event.type === "cancel")
      ? "cancelled"
      : "completed";

  return {
    task,
    status,
    // Only pending, rejected or worker-held tasks can still be cancelled
    canCancel: Boolean(active) && lastEvent.type !== "submission",
  };
}

const cancelMessages = {
  cancelled: "Task cancelled. It will not be offered to workers again.",
  assigned:
    "A worker has this task, so it was not withdrawn yet. It is cancelled as soon as they reject it or their time runs out. If they submit first, the submission counts.",
  submitted: "This task was already submitted and can no longer be cancelled.",
  not_found: "Task not found.",
} as const;

export const action = async ({ context, params }: ActionFunctionArgs) => {
  const id = params.id;

  if (!id) {
    throw new Response("Task ID is required", { status: 400 });
  }

  const outcome = await context.taskManager.cancelTask({ taskId: id });
  return { outcome, message: cancelMessages[outcome] };
};

export default function Component() {
  const { task, status, canCancel } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();

  return (
    <div className="px-6">
      <div className="flex items-center gap-3 mb-4">
        <h2>Task State</h2>
        <Badge variant="outline">{status}</Badge>
        {canCancel && (
          <Form
            method="post"
            className="ml-auto"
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
              disabled={navigation.state !== "idle"}
            >
              Cancel task
            </Button>
          </Form>
        )}
      </div>

      {actionData && (
        <p
          className={`mb-4 text-sm ${
            actionData.outcome === "cancelled"
              ? "text-green-600"
              : "text-muted-foreground"
          }`}
        >
          {actionData.message}
        </p>
      )}

      <JSONTreeViewer data={task.state}></JSONTreeViewer>
    </div>
  );
}
