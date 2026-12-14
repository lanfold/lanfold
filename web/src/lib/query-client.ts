import { QueryClient } from "@tanstack/react-query";
import { ApiFailure } from "@/api/client.ts";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 4xx will not fix itself; retry transient failures only.
      retry: (count, err) => count < 2 && !(err instanceof ApiFailure && err.status < 500),
      refetchOnWindowFocus: false,
    },
  },
});
