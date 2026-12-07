import { QueryClient } from '@tanstack/react-query';

// Cache data bersama (TanStack Query). Data dianggap segar 30 detik, disimpan 10 menit.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 10 * 60_000, retry: 1, refetchOnWindowFocus: true },
  },
});

// Panggil setelah mengubah data agar semua halaman memuat versi terbaru.
export const refresh = (...keys) =>
  keys.length ? Promise.all(keys.map((k) => queryClient.invalidateQueries({ queryKey: [k] }))) : queryClient.invalidateQueries();
