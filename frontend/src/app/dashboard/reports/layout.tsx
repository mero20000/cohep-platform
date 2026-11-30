import { RequirePermission } from '@/components/require-permission'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <RequirePermission roles={['super_admin', 'admin', 'principal', 'priest', 'curriculum_manager']}>{children}</RequirePermission>
}
