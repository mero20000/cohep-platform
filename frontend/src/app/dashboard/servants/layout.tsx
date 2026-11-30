import { RequirePermission } from '@/components/require-permission'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <RequirePermission permission="servant:view">{children}</RequirePermission>
}
