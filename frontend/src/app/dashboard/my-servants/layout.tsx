import { RequirePermission } from '@/components/require-permission'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <RequirePermission roles={['level_leader']}>{children}</RequirePermission>
}
