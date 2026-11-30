import { RequirePermission } from '@/components/require-permission'

export default function Layout({ children }: { children: React.ReactNode }) {
  return <RequirePermission roles={['super_admin', 'admin', 'principal', 'servant', 'group_leader', 'level_leader', 'curriculum_manager']}>{children}</RequirePermission>
}
