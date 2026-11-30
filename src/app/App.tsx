import { RouterProvider } from "@tanstack/react-router";
import { useState } from "react";
import { makeQueryClient, Providers } from "./providers";
import { makeRouter } from "./router";

export function App() {
  const [client] = useState(makeQueryClient);
  const [router] = useState(makeRouter);
  return (
    <Providers client={client}>
      <RouterProvider router={router} />
    </Providers>
  );
}
