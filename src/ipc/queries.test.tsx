import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { makeQueryClient } from "@/app/providers";
import { api } from "./index";
import { keys } from "./keys";
import { useJobs } from "./queries";
import type { JobProgress } from "./types";

afterEach(() => vi.restoreAllMocks());

it("keeps the end of a job that came in while the list was asked for", async () => {
  const job = (status: string) => ({ id: "j", status }) as JobProgress;
  let answer!: (jobs: JobProgress[]) => void;
  const asked = vi.spyOn(api, "jobs").mockImplementation(() => new Promise((r) => (answer = r)));
  const client = makeQueryClient();
  const { result } = renderHook(useJobs, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
  await act(async () => answer([job("running")]));
  await waitFor(() => expect(result.current.data?.[0]?.status).toBe("running"));

  const again = client.refetchQueries({ queryKey: keys.jobs });
  await waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
  // The job is over before the answer, which still says that it runs, is in.
  act(() => client.setQueryData(keys.jobs, [job("done")]));
  await act(async () => {
    answer([job("running")]);
    await again;
  });
  await waitFor(() => expect(client.isFetching()).toBe(0));
  expect(result.current.data?.[0]?.status).toBe("done");
});
