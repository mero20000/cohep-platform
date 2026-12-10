'use client'

import Image from 'next/image'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  Search, Plus, Pencil, Trash2, X, Loader2, Upload, UserCheck,
  User, Shield, GraduationCap, LayoutGrid, Rows3, Activity, Copy,
  Download, FileSpreadsheet, FileText, ChevronDown,
} from 'lucide-react'
import { StatCard } from '@/components/ui/stat-card'
import { EmptyState } from '@/components/ui/empty-state'
import { TableSkeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/toast'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { FormField } from '@/components/ui/form-field'
import { DatePicker } from '@/components/ui/date-picker'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { http } from '@/lib/http-client'
import { useMySchoolQuery } from '@/lib/use-my-school'
import { getSchoolId } from '@/lib/school'
import { fetchGroups, fetchActiveGrades, type GradeItem, type GroupOption } from '@/lib/grades'
import { useLanguage } from '@/lib/use-language'
import { SERVANT_ROLES, ROLES } from '@/lib/roles'
import { PhoneLink } from '@/app/dashboard/students/_components/phone-link'
import { usePermission } from '@/lib/use-permission'
import { exportServantsXlsx, exportServantsPdf, type ServantRow } from '@/lib/export-servants'

const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL?.replace('/api', '') || 'http://localhost:3001'

interface ServantRole {
  id: string; name: string; displayName: string
}

interface ServantUser {
  id: string; email: string; phone?: string;
  firstName: string; lastName: string;
  firstNameAr?: string; lastNameAr?: string;
  avatarUrl?: string; isActive: boolean;
  lastLoginAt?: string; schoolId: string;
  gender?: string;
  school?: {
    id: string; name: string; nameAr?: string; logoUrl?: string | null;
    church?: { id: string; name: string; nameAr?: string; logoUrl?: string | null };
  };
  userRoles: Array<{ role: ServantRole }>;
  metadata?: {
    teachingSubjects?: string[];
    teachingGender?: 'male' | 'female' | 'both';
    grade?: string;
    levelId?: string;
    groupId?: string;
    dateJoined?: string;
    dateOfBirth?: string;
  }
}

interface Level { id: string; name: string; number: number; status?: string }

interface CurriculumSubject { id: string; name: string; nameAr?: string; nameCoptic?: string; color?: string }

interface ImportRow {
  firstName: string; lastName: string; firstNameAr?: string; lastNameAr?: string;
  email?: string; phone?: string; gender?: string; roleName?: string;
  levelId?: string; groupId?: string; teachingSubjects: string[];
  _valid: boolean; _error?: string;
}

const TEACHING_SUBJECTS = [
  { value: 'coptic_hymns', label: 'Coptic Hymns', arabicLabel: 'ألحان قبطية' },
  { value: 'coptic_rites', label: 'Coptic Rites', arabicLabel: 'الطقوس القبطية' },
  { value: 'coptic_language', label: 'Coptic Language', arabicLabel: 'اللغة القبطية' },
]

// Map a servant teaching subject to the matching curriculum Subject name so the
// badge can reuse the curriculum subject's color.
const TEACHING_SUBJECT_NAME: Record<string, string> = {
  coptic_hymns: 'Coptic Hymns',
  coptic_rites: 'Coptic Rites',
  coptic_language: 'Coptic Language',
}

const VALID_TEACHING_SET = new Set(TEACHING_SUBJECTS.map(s => s.value))
const TEACHING_ALIASES: Record<string, string> = {
  'Coptic Hymns': 'coptic_hymns',
  'Coptic Rites': 'coptic_rites',
  'Coptic Language': 'coptic_language',
}
function normalizeTeachingSubject(v: string): string {
  const t = v.trim()
  return TEACHING_ALIASES[t] ?? t.toLowerCase().replace(/\s+/g, '_')
}

// Tint a badge with a hex color at low opacity (matching the existing
// `bg-*-50 text-*` aesthetic). Falls back to the default blue when no color.
const tintStyle = (color?: string): React.CSSProperties | undefined => {
  if (!color || !color.startsWith('#')) return undefined
  return { backgroundColor: `${color}1a`, color }
}

const ROLE_BADGE: Record<string, { bg: string; text: string; hierarchy?: string }> = {
  servant: { bg: 'bg-blue-50', text: 'text-blue-700', hierarchy: 'under group/level' },
  group_leader: { bg: 'bg-amber-50', text: 'text-amber-700', hierarchy: 'leads group' },
  level_leader: { bg: 'bg-purple-50', text: 'text-purple-700', hierarchy: 'manages level' },
}

export default function ServantsPage() {
  const { toast } = useToast()
  const lang = useLanguage()
  const { can } = usePermission()
  const [view, setView] = useState<'table' | 'cards'>(() => {
    try { return (localStorage.getItem('servants_view') as 'table' | 'cards') || 'cards' } catch { return 'cards' }
  })

  const toggleView = (v: 'table' | 'cards') => {
    setView(v)
    try { localStorage.setItem('servants_view', v) } catch {}
  }

  const canEdit = can('servant:edit')
  const canDelete = can('servant:delete')
  const canCreate = can('servant:create')
  const canImport = can('servant:import')
  const canExport = can('servant:export')

  const [servants, setServants] = useState<ServantUser[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterRole, setFilterRole] = useState('')
  const [filterLevel, setFilterLevel] = useState('')
  const [filterGroup, setFilterGroup] = useState('')
  const [filterSubject, setFilterSubject] = useState('')
  const [filterGrade, setFilterGrade] = useState('')
  const [filterGender, setFilterGender] = useState('')

  const [levels, setLevels] = useState<Level[]>([])
  const [activeGroups, setActiveGroups] = useState<GroupOption[]>([])
  const [grades, setGrades] = useState<GradeItem[]>([])
  const [subjects, setSubjects] = useState<CurriculumSubject[]>([])
  const [refLoadError, setRefLoadError] = useState(false)

  const [showForm, setShowForm] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [importRows, setImportRows] = useState<ImportRow[]>([])
  const [importFileError, setImportFileError] = useState('')
  const [importing, setImporting] = useState(false)
  const [editing, setEditing] = useState<ServantUser | null>(null)
  const [copyingFrom, setCopyingFrom] = useState<string | null>(null)
  const [form, setForm] = useState({
    firstName: '', lastName: '', firstNameAr: '', lastNameAr: '',
    email: '', phone: '', password: '',
    roleName: 'servant',
    levelId: '',
    groupId: '',
    teachingSubjects: [] as string[],
    teachingGender: '' as '' | 'male' | 'female' | 'both',
    grade: '',
    gender: '',
    dateJoined: '',
    dateOfBirth: '',
  })
  const [formError, setFormError] = useState('')
  const [emailError, setEmailError] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false)

  const [showDelete, setShowDelete] = useState(false)
  const [showBulkDelete, setShowBulkDelete] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [deleting, setDeleting] = useState<ServantUser | null>(null)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const exportMenuRef = useRef<HTMLDivElement>(null)

  const schoolId = getSchoolId()

  const fetchServants = useCallback(async () => {
    setLoading(true)
    try {
      const data = await http.get<ServantUser[]>('/servants')
      setServants(data)
    } catch (e: any) {
      toast('error', e?.message || (lang === 'ar' ? 'فشل تحميل الخدام' : 'Failed to load servants'))
    }
    setLoading(false)
  }, [toast])

  const fetchLevels = useCallback(async () => {
    try {
      const [levelData, groupData] = await Promise.all([
        http.get<Level[]>('/curriculum/levels', { schoolId: getSchoolId() }).catch(() => [] as Level[]),
        fetchGroups().catch(() => [] as GroupOption[]),
      ])
      setLevels(levelData)
      setActiveGroups(groupData.filter((g) => g.status !== 'inactive'))
    } catch (e: any) {
      toast('error', e?.message || (lang === 'ar' ? 'فشل تحميل المستويات' : 'Failed to load levels'))
    }
  }, [schoolId, toast])

  useEffect(() => {
    fetchServants(); fetchLevels()
  }, [fetchServants, fetchLevels])

  const loadReferenceData = useCallback(() => {
    setRefLoadError(false)
    fetchActiveGrades().then(setGrades).catch(() => setRefLoadError(true))
    http.get<CurriculumSubject[]>('/curriculum/subjects', { schoolId: getSchoolId() }).then(setSubjects).catch(() => setRefLoadError(true))
  }, [])

  useEffect(() => { loadReferenceData() }, [loadReferenceData])

  const mySchool = useMySchoolQuery()
  // null until /users/schools/me resolves; stays null on error (as before).
  const schoolIdentity = useMemo<{ name: string; nameAr?: string; churchName?: string; logoUrl?: string | null; churchLogoUrl?: string | null } | null>(() => {
    if (mySchool.data === undefined) return null
    const s = mySchool.data
    const churchName = s?.church?.name || s?.church?.schoolNameEn || ''
    const name = s?.church?.schoolNameEn || s?.name || ''
    const nameAr = s?.church?.schoolNameAr || s?.nameAr || ''
    const churchLogoUrl = s?.church?.logoUrl ? (s.church.logoUrl.startsWith('http') ? s.church.logoUrl : API_ORIGIN + s.church.logoUrl) : null
    const logoUrl = s?.logoUrl ? (s.logoUrl.startsWith('http') ? s.logoUrl : API_ORIGIN + s.logoUrl) : null
    return { name, nameAr, churchName, logoUrl, churchLogoUrl }
  }, [mySchool.data])

  useEffect(() => {
    const h = (e: MouseEvent) => { if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) setExportMenuOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])

  const formGroups = useMemo(() => activeGroups, [activeGroups])

  const roleOptions = useMemo<ServantRole[]>(() =>
    SERVANT_ROLES.map(v => {
      const r = ROLES.find(x => x.value === v)!
      return { id: v, name: v, displayName: lang === 'ar' ? r.labelAr : r.label }
    })
  , [lang])

  // Curriculum subjects carry a color; reuse it for the teaching badges.
  const teachingColorByName = useMemo(() => {
    const map = new Map<string, string>()
    for (const s of subjects) {
      if (s.color) {
        map.set(s.name.toLowerCase(), s.color)
        if (s.nameAr) map.set(s.nameAr.toLowerCase(), s.color)
        if (s.nameCoptic) map.set(s.nameCoptic.toLowerCase(), s.color)
      }
    }
    return map
  }, [subjects])

  const teachingColor = (value: string): string | undefined => {
    const name = TEACHING_SUBJECT_NAME[value]
    return name ? teachingColorByName.get(name.toLowerCase()) : undefined
  }

  const gradeOptions = useMemo(() => {
    const seen = new Set<string>()
    const out: string[] = []
    for (const g of grades) {
      if (g.status === 'inactive') continue
      if (!seen.has(g.name)) { seen.add(g.name); out.push(g.name) }
    }
    return out
  }, [grades])

  const filteredServants = useMemo(() => {
    return servants.filter(s => {
      if (search) {
        const q = search.toLowerCase()
        const name = `${s.firstName} ${s.lastName}`.toLowerCase()
        const email = s.email.toLowerCase()
        if (!name.includes(q) && !email.includes(q)) return false
      }
      if (filterRole && !s.userRoles?.some(ur => ur.role.name === filterRole)) return false
      const meta = s.metadata || {}
      if (filterLevel && meta.levelId !== filterLevel) return false
      if (filterGroup && meta.groupId !== filterGroup) return false
      if (filterGrade && meta.grade !== filterGrade) return false
      if (filterSubject) {
        const have = (meta.teachingSubjects ?? []).map(normalizeTeachingSubject)
        if (!have.includes(filterSubject)) return false
      }
      if (filterGender && s.gender !== filterGender) return false
      return true
    })
  }, [servants, search, filterRole, filterLevel, filterGroup, filterGrade, filterSubject, filterGender])

  const servantRole = (u: ServantUser): ServantRole | undefined => {
    for (const rn of SERVANT_ROLES) {
      const found = u.userRoles?.find(ur => ur.role.name === rn)
      if (found) return found.role
    }
    return undefined
  }

  const assignmentLabel = (meta: ServantUser['metadata']) => {
    if (!meta) return '—'
    const group = activeGroups.find(g => g.id === meta.groupId)?.name
    const level = levels.find(l => l.id === meta.levelId)?.name
    const grade = meta.grade
    if (grade) return grade
    if (level && group) return `${level} / ${group}`
    return group || level || '—'
  }

  const stats = useMemo(() => {
    const total = filteredServants.length
    const active = filteredServants.filter(s => s.isActive).length
    const inactive = filteredServants.filter(s => !s.isActive).length
    const byRole: Record<string, number> = {}
    const bySubject: Record<string, number> = {}
    filteredServants.forEach(s => {
      const role = servantRole(s)
      const rn = role?.name || 'unknown'
      byRole[rn] = (byRole[rn] || 0) + 1
      const subjects = s.metadata?.teachingSubjects || []
      subjects.forEach(sub => { bySubject[sub] = (bySubject[sub] || 0) + 1 })
    })
    return { total, active, inactive, byRole, bySubject }
  }, [filteredServants])

  const handleFormatExport = async (format: 'xlsx' | 'pdf') => {
    setExportMenuOpen(false)
    try {
      const rows: ServantRow[] = filteredServants.map(s => {
        const meta = s.metadata || {}
        const levelName = meta.levelId ? levels.find(l => l.id === meta.levelId)?.name || '' : ''
        const groupName = meta.groupId ? activeGroups.find(g => g.id === meta.groupId)?.name || '' : ''
        return {
          firstName: s.firstName,
          lastName: s.lastName,
          firstNameAr: s.firstNameAr,
          lastNameAr: s.lastNameAr,
          email: s.email,
          phone: s.phone,
          roles: (s.userRoles || []).map(ur => ur.role.displayName || ur.role.name),
          groupName,
          levelName,
          isActive: s.isActive,
          joinedAt: meta.dateJoined,
        }
      })
      if (format === 'xlsx') await exportServantsXlsx(rows, lang)
      else await exportServantsPdf(rows, lang)
      toast('success', lang === 'ar' ? 'تم التصدير بنجاح' : 'Export completed')
    } catch (err) {
      console.error('Export failed', err)
      toast('error', lang === 'ar' ? 'فشل التصدير' : 'Export failed')
    }
  }

  const validateEmail = (email: string): string => {
    if (!email.trim()) return lang === 'ar' ? 'البريد الإلكتروني مطلوب' : 'Email is required'
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!re.test(email.trim())) return lang === 'ar' ? 'البريد الإلكتروني غير صالح' : 'Invalid email format'
    return ''
  }

  const updateField = (field: string, value: any) => {
    setForm(prev => ({ ...prev, [field]: value }))
    setDirty(true)
    if (field === 'email') {
      setEmailError(validateEmail(value))
    }
  }

  const revokePhoto = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPhotoFile(null)
    setPreviewUrl(null)
  }

  const openCreate = () => {
    setEditing(null)
    setForm({ firstName: '', lastName: '', firstNameAr: '', lastNameAr: '', email: '', phone: '', password: '', roleName: 'servant', levelId: '', groupId: '', teachingSubjects: [], teachingGender: '', grade: '', gender: '', dateJoined: '', dateOfBirth: '' })
    revokePhoto()
    setFormError('')
    setEmailError('')
    setDirty(false)
    setShowForm(true)
  }

  const openEdit = (s: ServantUser) => {
    const meta = s.metadata || {}
    setEditing(s)
    setForm({
      firstName: s.firstName, lastName: s.lastName,
      firstNameAr: s.firstNameAr || '', lastNameAr: s.lastNameAr || '',
      email: s.email, phone: s.phone || '', password: '',
      roleName: servantRole(s)?.name || 'servant',
      levelId: meta.levelId || '',
      groupId: meta.groupId || '',
      teachingSubjects: meta.teachingSubjects || [],
      teachingGender: meta.teachingGender || '',
      grade: meta.grade || '',
      gender: (s as any).gender || '',
      dateJoined: meta.dateJoined || '',
      dateOfBirth: meta.dateOfBirth || '',
    })
    revokePhoto()
    setFormError('')
    setEmailError('')
    setDirty(false)
    setShowForm(true)
  }

  // Prefills the form with a servant's role/assignment/data but clears
  // unique credentials and name so a new servant can be created quickly.
  const openCopy = (s: ServantUser) => {
    const meta = s.metadata || {}
    setEditing(null)
    setCopyingFrom(s.id)
    setForm({
      firstName: '', lastName: '', firstNameAr: '', lastNameAr: '',
      email: '', phone: '', password: '',
      roleName: servantRole(s)?.name || 'servant',
      levelId: meta.levelId || '',
      groupId: meta.groupId || '',
      teachingSubjects: meta.teachingSubjects || [],
      teachingGender: meta.teachingGender || '',
      grade: meta.grade || '',
      gender: (s as any).gender || '',
      dateJoined: '',
      dateOfBirth: meta.dateOfBirth || '',
    })
    revokePhoto()
    setFormError('')
    setEmailError('')
    setDirty(false)
    setShowForm(true)
  }

  const handleCloseForm = () => {
    setCopyingFrom(null)
    if (dirty) {
      setShowDiscardConfirm(true)
    } else {
      revokePhoto()
      setShowForm(false)
    }
  }

  const handleSave = async () => {
    setFormError('')
    const err = validateEmail(form.email)
    if (err) {
      setEmailError(err)
      setFormError(err)
      return
    }
    if (!form.firstName.trim() || !form.lastName.trim()) {
      setFormError(lang === 'ar' ? 'الاسم مطلوب' : 'Name is required')
      return
    }
    if (!form.gender) {
      setFormError(lang === 'ar' ? 'الجنس مطلوب' : 'Gender is required')
      return
    }
    setSaving(true)
    try {
      let avatarUrl = editing?.avatarUrl
      if (photoFile) {
        const fd = new FormData()
        fd.append('file', photoFile)
        const uploadResult = await http.upload<{ url: string }>('/upload/avatar', fd)
        avatarUrl = uploadResult.url
      }

      const body: Record<string, any> = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        firstNameAr: form.firstNameAr.trim() || undefined,
        lastNameAr: form.lastNameAr.trim() || undefined,
        phone: form.phone.trim() || undefined,
        roleName: form.roleName,
        schoolId,
        gender: form.gender,
        metadata: {
          teachingSubjects: form.teachingSubjects,
          teachingGender: form.teachingGender || undefined,
          levelId: form.levelId || undefined,
          groupId: form.groupId || undefined,
          grade: form.grade || undefined,
          dateJoined: form.dateJoined || undefined,
          dateOfBirth: form.dateOfBirth || undefined,
        },
      }
      if (avatarUrl) body.avatarUrl = avatarUrl

      body.email = form.email.trim()
      if (editing) {
        await http.patch(`/users/${editing.id}`, body)
        toast('success', lang === 'ar' ? 'تم تحديث الخادم' : 'Servant updated')
      } else {
        body.password = form.password || 'Password123!'
        await http.post('/users', body)
        toast('success', lang === 'ar' ? 'تم إنشاء الخادم' : 'Servant created')
      }
      setShowForm(false)
      revokePhoto()
      fetchServants()
    } catch (err: any) {
      const msg = err?.message || (lang === 'ar' ? 'فشل الحفظ' : 'Failed to save')
      setFormError(msg)
      toast('error', msg)
    }
    setSaving(false)
  }

  const handleDelete = async () => {
    if (!deleting) return
    try {
      await http.delete(`/users/${deleting.id}`)
      setShowDelete(false)
      setDeleting(null)
      fetchServants()
      toast('success', lang === 'ar' ? 'تم حذف الخادم' : 'Servant removed')
    } catch (e: any) {
      toast('error', e?.message || (lang === 'ar' ? 'فشل حذف الخادم' : 'Failed to delete servant'))
    }
  }

  const toggleSelect = (id: string) =>
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])

  const toggleSelectAll = () =>
    setSelectedIds(prev =>
      filteredServants.length > 0 && prev.length === filteredServants.length
        ? []
        : filteredServants.filter(s => prev.includes(s.id)).length === prev.length
          ? filteredServants.map(s => s.id)
          : [...new Set([...prev, ...filteredServants.map(s => s.id)])])

  const toggleActive = async (s: ServantUser) => {
    try {
      await http.patch(`/servants/${s.id}/toggle-active`, {})
      setServants(prev => prev.map(x => x.id === s.id ? { ...x, isActive: !x.isActive } : x))
      toast('success', lang === 'ar' ? `${s.isActive ? 'تم إيقاف' : 'تم تفعيل'} ${s.firstName}` : (s.isActive ? 'Deactivated' : 'Activated') + ` ${s.firstName}`)
    } catch (e: any) {
      toast('error', e?.message || (lang === 'ar' ? 'فشل تغيير الحالة' : 'Failed to toggle status'))
    }
  }

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return
    try {
      await http.post<{ deleted: number }>('/users/bulk-delete', { ids: selectedIds })
      setShowBulkDelete(false)
      setSelectedIds([])
      fetchServants()
      toast('success', lang === 'ar' ? 'تم حذف الخدام' : 'Servants removed')
    } catch (e: any) {
      toast('error', e?.message || (lang === 'ar' ? 'فشل حذف الخدام' : 'Failed to delete servants'))
    }
  }

  const handleExport = () => {
    const selected = servants.filter((s) => selectedIds.includes(s.id))
    if (selected.length === 0) return
    const escape = (v: any) => String(v ?? '')
    const rows = [
      ['Name', 'Name (Ar)', 'Email', 'Phone', 'Gender', 'Role', 'Level', 'Group', 'Teaching Subjects', 'Church', 'School', 'Date Joined', 'Date of Birth'],
      ...selected.map((s) => {
        const meta = s.metadata || {}
        const role = servantRole(s)?.name || ''
        const levelName = meta.levelId ? levels.find((l) => l.id === meta.levelId)?.name || '' : ''
        const groupName = meta.groupId ? activeGroups.find((g) => g.id === meta.groupId)?.name || '' : ''
        return [
          `${s.firstName} ${s.lastName}`.trim(),
          `${s.firstNameAr || ''} ${s.lastNameAr || ''}`.trim(),
          s.email, s.phone || '', s.gender || '',
          role,
          levelName, groupName,
          (meta.teachingSubjects || []).join('; '),
          s.school?.church?.name || '', s.school?.name || '',
          meta.dateJoined || '', meta.dateOfBirth || '',
        ]
      }),
    ]
    const csv = rows.map((r) => r.map((c) => {
      let val = escape(c).replace(/"/g, '""')
      if (/^[=+\-@]/.test(val)) val = `'${val}`
      return `"${val}"`
    }).join(',')).join('\n')
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `servants-selected-${new Date().toISOString().split('T')[0]}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const downloadTemplate = () => {
    const tpl = [['FirstName','LastName','FirstNameAr','LastNameAr','Email','Phone','Gender','Role','Level','Group','TeachingSubjects']].map((r) =>
      r.map((c) => `"${c}"`).join(',')).join('\n')
    const blob = new Blob([`\uFEFF${tpl}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = 'servants-import-template.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const parseCSV = (text: string): string[][] => {
    const rows: string[][] = []
    let row: string[] = [], cur = '', inQ = false
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { cur += '"'; i++ } else inQ = false
        } else cur += c
      } else if (c === '"') inQ = true
      else if (c === ',') { row.push(cur); cur = '' }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = [] }
      else cur += c
    }
    if (cur !== '' || row.length > 0) { row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row) }
    return rows
  }

  const onImportFile = (file: File) => {
    setImportFileError('')
    const reader = new FileReader()
    reader.onload = () => {
      const text = String(reader.result || '').replace(/^\uFEFF/, '')
      const parsed = parseCSV(text)
      if (parsed.length === 0) { setImportFileError(lang === 'ar' ? 'ملف فارغ' : 'Empty file'); return }
      const header = parsed[0].map((h) => h.trim())
      const idx = (name: string) => header.indexOf(name)
      const rows = parsed.slice(1).map((r) => {
        const get = (n: string) => (idx(n) >= 0 ? (r[idx(n)] || '').trim() : '')
        const firstName = get('FirstName')
        const lastName = get('LastName')
        const email = get('Email')
        const gender = get('Gender').toLowerCase()
        const levelName = get('Level')
        const groupName = get('Group')
        const roleName = (get('Role') || 'servant').toLowerCase()
        let _error = ''
        const rawTeaching = get('TeachingSubjects').split(';').map((s) => s.trim()).filter(Boolean)
        const teaching = [...new Set(rawTeaching.map(normalizeTeachingSubject).filter(v => VALID_TEACHING_SET.has(v)))]
        const invalidTeaching = rawTeaching.filter(s => !VALID_TEACHING_SET.has(normalizeTeachingSubject(s)))
        if (invalidTeaching.length > 0) _error = _error || (lang === 'ar' ? `مواد تدريس غير صالحة: ${invalidTeaching.join(', ')}` : `Invalid TeachingSubjects: ${invalidTeaching.join(', ')}`)
        if (!firstName || !lastName) _error = lang === 'ar' ? 'الاسم مطلوب' : 'Name required'
        else if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) _error = lang === 'ar' ? 'بريد غير صالح' : 'Invalid email'
        else if (gender && !['female', 'male'].includes(gender)) _error = lang === 'ar' ? 'جنس غير صالح' : 'Invalid gender'
        const levelId = levelName ? levels.find((l) => l.name === levelName)?.id || '' : ''
        const groupId = groupName ? activeGroups.find((g) => g.name === groupName)?.id || '' : ''
        if (levelName && !levelId) _error = _error || (lang === 'ar' ? `مستوى غير موجود: ${levelName}` : `Unknown level: ${levelName}`)
        if (groupName && !groupId) _error = _error || (lang === 'ar' ? `مجموعة غير موجودة: ${groupName}` : `Unknown group: ${groupName}`)
        return { firstName, lastName, firstNameAr: get('FirstNameAr'), lastNameAr: get('LastNameAr'), email, phone: get('Phone'), gender, roleName, levelId, groupId, teachingSubjects: teaching, _valid: !_error, _error }
      })
      setImportRows(rows)
    }
    reader.readAsText(file)
  }

  const runImport = async () => {
    const valid = importRows.filter((r) => r._valid)
    if (valid.length === 0) return
    setImporting(true)
    try {
      const payload = valid.map(r => ({
        firstName: r.firstName, lastName: r.lastName,
        firstNameAr: r.firstNameAr || undefined, lastNameAr: r.lastNameAr || undefined,
        email: r.email || `${r.firstName.toLowerCase()}.${r.lastName.toLowerCase()}@servant.example.com`,
        phone: r.phone || undefined, gender: r.gender || 'male', roleName: r.roleName || 'servant',
        password: 'Password123!',
        metadata: {
          teachingSubjects: r.teachingSubjects,
          levelId: r.levelId || undefined,
          groupId: r.groupId || undefined,
        },
      }))
      const res: any = await http.post('/users/bulk-import', { users: payload }, { schoolId })
      const created = res?.created ?? valid.length
      const failed = res?.failed ?? 0
      toast(created > 0 ? 'success' : 'error',
        lang === 'ar' ? `تم إنشاء ${created} خادم، فشل ${failed}` : `Created ${created} servants, ${failed} failed`)
    } catch (err: any) {
      toast('error', err?.message || (lang === 'ar' ? 'فشل الاستيراد' : 'Import failed'))
    }
    setImporting(false)
    setShowImport(false)
    setImportRows([])
    fetchServants()
  }

  const toggleSubject = (sub: string) => {
    setForm(prev => ({
      ...prev,
      teachingSubjects: prev.teachingSubjects.includes(sub)
        ? prev.teachingSubjects.filter(s => s !== sub)
        : [...prev.teachingSubjects, sub],
    }))
  }

  const selectGrade = (grade: string) => {
    const item = grades.find(g => g.status !== 'inactive' && g.name === grade)
    setForm(prev => ({
      ...prev,
      grade,
      groupId: item?.groupId || '',
    }))
    setDirty(true)
  }

  const hasActiveFilters = search || filterRole || filterLevel || filterGroup || filterSubject || filterGrade || filterGender

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3 mb-1">
            {schoolIdentity?.churchLogoUrl && (
              <Image src={schoolIdentity.churchLogoUrl} alt={schoolIdentity.churchName || ''} width={40} height={40}
                className="rounded-xl border border-gray-200 object-cover shrink-0 hidden sm:block" />
            )}
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{lang === 'ar' ? 'الخدام' : 'Servants'}</h1>
              {schoolIdentity && (
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-xs font-medium text-blue-700 bg-blue-50 rounded-lg px-2 py-0.5">{schoolIdentity.churchName}</span>
                  <span className="text-gray-300 text-xs">·</span>
                  <span className="text-xs text-gray-500">{lang === 'ar' && schoolIdentity.nameAr ? schoolIdentity.nameAr : schoolIdentity.name}</span>
                </div>
              )}
            </div>
          </div>
          <p className="text-sm text-gray-500 mt-1">{lang === 'ar' ? 'إدارة المعلمين وقادة المجموعات وقادة المستويات' : 'Manage teachers, group leaders, and level leaders'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canCreate && (
            <Button onClick={openCreate}
              >
              <Plus className="h-4 w-4" /> {lang === 'ar' ? 'إضافة خادم' : 'Add Servant'}
            </Button>
          )}
          {canImport && (
            <Button variant="outline" size="sm" onClick={() => setShowImport(true)}>
              <Upload className="h-4 w-4" /> {lang === 'ar' ? 'استيراد' : 'Import'}
            </Button>
          )}
          {canExport && <div className="relative" ref={exportMenuRef}>
            <Button variant="outline" size="sm" onClick={() => setExportMenuOpen(!exportMenuOpen)}>
              <Download className="h-4 w-4" />{lang === 'ar' ? 'تصدير' : 'Export'}<ChevronDown className="h-3 w-3 ms-1" />
            </Button>
            {exportMenuOpen && <div className="absolute right-0 top-full mt-1 w-44 rounded-md border bg-white shadow-lg z-50">
              <button className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-gray-100" onClick={() => handleFormatExport('xlsx')}><FileSpreadsheet className="h-4 w-4 text-green-600" />{lang === 'ar' ? 'تصدير XLSX' : 'Export XLSX'}</button>
              <button className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-gray-100" onClick={() => handleFormatExport('pdf')}><FileText className="h-4 w-4 text-red-600" />{lang === 'ar' ? 'تصدير PDF' : 'Export PDF'}</button>
            </div>}
          </div>}
          <div className="flex items-center rounded-lg border border-gray-200 bg-white p-0.5">
            <button type="button" onClick={() => toggleView('cards')}
              className={`flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${view === 'cards' ? 'bg-gold-500 text-gray-950' : 'text-gray-600 hover:text-gray-900'}`}>
              <LayoutGrid className="h-3.5 w-3.5" />
              {lang === 'ar' ? 'بطاقات' : 'Cards'}
            </button>
            <button type="button" onClick={() => toggleView('table')}
              className={`flex min-h-[44px] items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${view === 'table' ? 'bg-gold-500 text-gray-950' : 'text-gray-600 hover:text-gray-900'}`}>
              <Rows3 className="h-3.5 w-3.5" />
              {lang === 'ar' ? 'جدول' : 'Table'}
            </button>
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <StatCard delay={0} label={lang === 'ar' ? 'الإجمالي' : 'Total'} value={stats.total} icon={UserCheck} iconBg="bg-blue-50" iconColor="text-blue-700" />
        <StatCard delay={0.05} label={lang === 'ar' ? 'نشط' : 'Active'} value={stats.active} icon={User} iconBg="bg-green-50" iconColor="text-green-700" />
        <StatCard delay={0.1} label={lang === 'ar' ? 'غير نشط' : 'Inactive'} value={stats.inactive} icon={User} iconBg="bg-gray-100" iconColor="text-gray-600" />
        <StatCard delay={0.15} label={lang === 'ar' ? 'قادة' : 'Leaders'} value={(stats.byRole['group_leader'] || 0) + (stats.byRole['level_leader'] || 0)} icon={Shield} iconBg="bg-amber-50" iconColor="text-amber-600" />
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-gray-200 bg-white">
        {refLoadError && (
          <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-6 py-2 text-sm text-amber-800">
            <span>{lang === 'ar' ? 'تعذر تحميل المراحل والمواد. قد تكون قوائم التصفية ناقصة.' : 'Could not load grades and subjects. Filter lists may be incomplete.'}</span>
            <button type="button" onClick={loadReferenceData} className="font-semibold underline hover:no-underline">{lang === 'ar' ? 'إعادة المحاولة' : 'Retry'}</button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 px-6 py-3">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="absolute inset-s-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
            <input type="text" aria-label={lang === 'ar' ? 'بحث عن خدام' : 'Search servants'} placeholder={lang === 'ar' ? 'بحث عن خدام...' : 'Search servants...'} value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full rounded-lg border border-gray-300 ps-9 pe-3 py-2 text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500" />
          </div>
          <select aria-label={lang === 'ar' ? 'تصفية حسب الدور' : 'Filter by role'} value={filterRole} onChange={e => setFilterRole(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'جميع الأدوار' : 'All Roles'}</option>
            {roleOptions.map(r => (
              <option key={r.name} value={r.name}>{r.displayName}</option>
            ))}
          </select>
          <select aria-label={lang === 'ar' ? 'تصفية حسب المستوى' : 'Filter by level'} value={filterLevel} onChange={e => { setFilterLevel(e.target.value); setFilterGroup('') }}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'جميع المستويات' : 'All Levels'}</option>
            {levels.filter(l => l.status !== 'inactive').map(l => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
          <select aria-label={lang === 'ar' ? 'تصفية حسب المجموعة' : 'Filter by group'} value={filterGroup} onChange={e => setFilterGroup(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'جميع المجموعات' : 'All Groups'}</option>
            {formGroups.map(g => (
              <option key={g.id} value={g.id}>{g.name}</option>
            ))}
          </select>
          <select aria-label={lang === 'ar' ? 'تصفية حسب المادة' : 'Filter by subject'} value={filterSubject} onChange={e => setFilterSubject(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'جميع المواد' : 'All Subjects'}</option>
            {TEACHING_SUBJECTS.map(s => (
              <option key={s.value} value={s.value}>{lang === 'ar' ? s.arabicLabel : s.label}</option>
            ))}
          </select>
          <select aria-label={lang === 'ar' ? 'تصفية حسب المرحلة' : 'Filter by grade'} value={filterGrade} onChange={e => setFilterGrade(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'جميع المراحل' : 'All Grades'}</option>
            {gradeOptions.map(g => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>
          <select aria-label={lang === 'ar' ? 'تصفية حسب الجنس' : 'Filter by gender'} value={filterGender} onChange={e => setFilterGender(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-base sm:text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
            <option value="">{lang === 'ar' ? 'كل الجنس' : 'All genders'}</option>
            <option value="female">{lang === 'ar' ? 'أنثى' : 'Female'}</option>
            <option value="male">{lang === 'ar' ? 'ذكر' : 'Male'}</option>
          </select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={() => { setSearch(''); setFilterRole(''); setFilterLevel(''); setFilterGroup(''); setFilterSubject(''); setFilterGrade(''); setFilterGender('') }}
              >
              <X className="h-4 w-4 inline ms-1" />{lang === 'ar' ? 'مسح' : 'Clear'}
            </Button>
          )}
        </div>

        {selectedIds.length > 0 && (canDelete || canExport) && (
          <div className="flex items-center gap-3 border-t border-gray-100 bg-gray-50/60 px-6 py-2.5 text-sm">
            <span className="font-medium text-gray-700">
              {lang === 'ar' ? `${selectedIds.length} تم تحديد` : `${selectedIds.length} selected`}
            </span>
            {canExport && (
              <Button variant="outline" size="sm" onClick={handleExport}>
                <Upload className="h-4 w-4 rotate-180" /> {lang === 'ar' ? 'تصدير' : 'Export'}
              </Button>
            )}
            {canDelete && (
              <Button variant="destructive" size="sm" onClick={() => setShowBulkDelete(true)}>
                <Trash2 className="h-4 w-4" />
                {lang === 'ar' ? `حذف (${selectedIds.length})` : `Delete selected (${selectedIds.length})`}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>
              {lang === 'ar' ? 'إلغاء التحديد' : 'Clear selection'}
            </Button>
          </div>
        )}

        {/* Table */}
        {loading ? (
          <div className="py-6">
            <TableSkeleton rows={6} cols={5} />
          </div>
        ) : filteredServants.length === 0 ? (
          <EmptyState
            size="md"
            title={lang === 'ar' ? 'لم يتم العثور على خدام' : 'No servants found'}
            description={servants.length === 0
              ? (lang === 'ar' ? 'ابدأ بإضافة أول خادم إلى مدرستك.' : 'Start by adding your first servant.')
              : (lang === 'ar' ? 'جرب تعديل معايير البحث أو مسح الفلاتر.' : 'Try adjusting your search or clearing the filters.')}
            icon={UserCheck}
            action={
              hasActiveFilters ? (
                <Button variant="outline" size="sm" onClick={() => { setSearch(''); setFilterRole(''); setFilterLevel(''); setFilterGroup(''); setFilterSubject(''); setFilterGrade(''); setFilterGender('') }}>
                  <X className="h-4 w-4 inline ms-1" />{lang === 'ar' ? 'مسح الفلاتر' : 'Clear Filters'}
                </Button>
              ) : canCreate ? (
                <Button size="sm" onClick={openCreate}>
                  <Plus className="h-4 w-4" />{lang === 'ar' ? 'إضافة خادم' : 'Add Servant'}
                </Button>
              ) : null
            }
          />
        ) : view === 'table' ? (
          <div className="overflow-x-auto table-to-cards">
            <table className="w-full">
              <thead>
                <tr className="border-t border-gray-100 bg-gray-50/50">
                  {canDelete && (
                    <th className="px-4 py-3 w-10">
                      <input type="checkbox" aria-label={lang === 'ar' ? 'تحديد الكل' : 'Select all'}
                        checked={selectedIds.length === filteredServants.length && filteredServants.length > 0}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500" />
                    </th>
                  )}
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{lang === 'ar' ? 'الخادم' : 'Servant'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500">{lang === 'ar' ? 'الدور' : 'Role'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500 hidden md:table-cell">{lang === 'ar' ? 'الجنس' : 'Gender'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500 hidden lg:table-cell">{lang === 'ar' ? 'الكنيسة / المدرسة' : 'Church / School'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500 hidden md:table-cell">{lang === 'ar' ? 'المستوى / المجموعة' : 'Level / Group'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500 hidden lg:table-cell">{lang === 'ar' ? 'التدريس' : 'Teaching'}</th>
                  <th className="px-6 py-3 text-start text-xs font-medium uppercase tracking-wider text-gray-500 hidden lg:table-cell">{lang === 'ar' ? 'الاتصال' : 'Contact'}</th>
                  {(canEdit || canDelete) && (
                    <th className="px-6 py-3 text-end text-xs font-medium uppercase tracking-wider text-gray-500">{lang === 'ar' ? 'الإجراءات' : 'Actions'}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredServants.map(s => {
                  const role = servantRole(s)
                  const meta = s.metadata || {}
                  const badgeStyle = ROLE_BADGE[role?.name || 'servant'] || ROLE_BADGE.servant
                  return (
                    <tr key={s.id} className="hover:bg-gray-50/50 active:bg-gray-100/50 transition-colors">
                      {canDelete && (
                        <td className="px-4 py-3.5 w-10">
                          <input type="checkbox" aria-label={lang === 'ar' ? 'تحديد' : 'Select'}
                            checked={selectedIds.includes(s.id)}
                            onChange={() => toggleSelect(s.id)}
                            className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500" />
                        </td>
                      )}
                      <td data-label="Servant" className="px-6 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-50 overflow-hidden shrink-0">
                            {s.avatarUrl ? (
                              <Image src={s.avatarUrl.startsWith('http') ? s.avatarUrl : `${API_ORIGIN}${s.avatarUrl}`} alt="" width={36} height={36} className="h-9 w-9 object-cover" priority  />
                            ) : (
                              <span className="text-sm font-bold text-blue-700">{s.firstName[0]}{s.lastName[0]}</span>
                            )}
                          </div>
                          <div>
                             <div className="flex items-center gap-2 text-sm font-medium text-gray-900">
                               <span>{s.firstName} {s.lastName}</span>
                               <button type="button" onClick={() => toggleActive(s)} aria-label={lang === 'ar' ? (s.isActive ? 'إيقاف' : 'تفعيل') : (s.isActive ? 'Deactivate' : 'Activate')} title={s.isActive ? (lang === 'ar' ? 'نشط — انقر لإيقاف' : 'Active — click to deactivate') : (lang === 'ar' ? 'غير نشط — انقر لتفعيل' : 'Inactive — click to activate')}
                                 className={`inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-blue-500 ${s.isActive ? 'bg-green-500' : 'bg-gray-300'}`}>
                                 <span className={`inline-block h-4 w-4 translate-x-0.5 rounded-full bg-white shadow-sm ${s.isActive ? 'translate-x-6' : 'translate-x-0.5'}`} />
                               </button>
                             </div>
                            <div className="text-xs text-gray-500">{s.email}</div>
                          </div>
                        </div>
                      </td>
                      <td data-label="Role" className="px-6 py-3.5">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border ${badgeStyle.bg} ${badgeStyle.text} border-transparent`}>
                          {role?.displayName || (lang === 'ar' ? 'خادم' : 'Servant')}
                        </span>
                        <span className="text-xs text-gray-500 ms-1">{ROLE_BADGE[role?.name || 'servant']?.hierarchy || '—'}</span>
                      </td>
                      <td data-label="Gender" className="px-6 py-3.5 hidden md:table-cell">
                        {s.gender ? (
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${s.gender === 'female' ? 'bg-pink-50 text-pink-700' : 'bg-blue-50 text-blue-700'}`}>
                            {lang === 'ar' ? (s.gender === 'female' ? 'أنثى' : 'ذكر') : s.gender === 'female' ? 'Female' : 'Male'}
                          </span>
                        ) : '—'}
                      </td>
                      <td data-label="Church / School" className="px-6 py-3.5 hidden lg:table-cell text-sm text-gray-600">
                        {s.school ? (
                          <div className="flex flex-col">
                            {s.school.church?.name && <span>{s.school.church.name}</span>}
                            <span className="text-xs text-gray-500">{s.school.name}</span>
                          </div>
                        ) : '—'}
                      </td>
                      <td data-label="Level / Group" className="px-6 py-3.5 text-sm text-gray-600 hidden md:table-cell">
                        {assignmentLabel(meta)}
                      </td>
                      <td data-label="Teaching" className="px-6 py-3.5 hidden lg:table-cell">
                        <div className="flex flex-wrap gap-1">
                          {(meta.teachingSubjects || []).length > 0
                            ? meta.teachingSubjects!.map(sub => {
                                const color = teachingColor(sub)
                                return (
                                  <span key={sub} className={`text-xs px-1.5 py-0.5 rounded ${color ? '' : 'bg-blue-50 text-blue-700'}`} style={tintStyle(color)}>
                                    {lang === 'ar' ? (TEACHING_SUBJECTS.find(t => t.value === sub)?.arabicLabel) || sub : (TEACHING_SUBJECTS.find(t => t.value === sub)?.label || sub)}
                                  </span>
                                )
                              })
                            : <span className="text-sm text-gray-500">—</span>}
                        </div>
                      </td>
                      <td data-label="Contact" className="px-6 py-3.5 hidden lg:table-cell">
                        <div className="text-sm text-gray-600">
                          {s.phone ? <PhoneLink phone={s.phone} lang={lang} /> : <span className="text-sm text-gray-500">&mdash;</span>}
                        </div>
                      </td>
                       {(canEdit || canDelete || canCreate) && (
                         <td data-label="Actions" className="px-6 py-3.5 text-end">
                           <div className="flex items-center justify-end gap-1">
                              {canEdit && (
                               <Button variant="ghost" size="icon" onClick={() => openEdit(s)} aria-label={lang === 'ar' ? `تعديل ${s.firstName}` : `Edit ${s.firstName}`} title={lang === 'ar' ? 'تعديل' : 'Edit'}
                                 >
                                 <Pencil className="h-4 w-4" />
                               </Button>
                             )}
                             {canCreate && (
                               <Button variant="ghost" size="icon" onClick={() => openCopy(s)} aria-label={lang === 'ar' ? `نسخ ${s.firstName}` : `Copy ${s.firstName}`} title={lang === 'ar' ? 'نسخ' : 'Copy'}
                                 >
                                 <Copy className="h-4 w-4" />
                               </Button>
                             )}
                            {canDelete && (
                              <Button variant="ghost" size="icon" onClick={() => { setDeleting(s); setShowDelete(true) }} aria-label={lang === 'ar' ? `حذف ${s.firstName}` : `Delete ${s.firstName}`} title={lang === 'ar' ? 'حذف' : 'Delete'}
                                >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
            {filteredServants.map(s => {
              const role = servantRole(s)
              const meta = s.metadata || {}
              const badgeStyle = ROLE_BADGE[role?.name || 'servant'] || ROLE_BADGE.servant
              return (
                <div key={s.id} className="rounded-xl border border-gray-200 bg-white p-5 shadow-xs hover:shadow-md transition-shadow">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 overflow-hidden shrink-0">
                        {s.avatarUrl ? (
                          <Image src={s.avatarUrl.startsWith('http') ? s.avatarUrl : `${API_ORIGIN}${s.avatarUrl}`} alt="" width={44} height={44} className="h-11 w-11 object-cover" priority />
                        ) : (
                          <span className="text-sm font-bold text-blue-700">{s.firstName[0]}{s.lastName[0]}</span>
                        )}
                      </div>
                      <div>
                         <div className="flex items-center gap-2 text-sm font-medium text-gray-900">
                           <span>{s.firstName} {s.lastName}</span>
                           <button type="button" onClick={() => toggleActive(s)} aria-label={lang === 'ar' ? (s.isActive ? 'إيقاف' : 'تفعيل') : (s.isActive ? 'Deactivate' : 'Activate')} title={s.isActive ? (lang === 'ar' ? 'نشط — انقر لإيقاف' : 'Active — click to deactivate') : (lang === 'ar' ? 'غير نشط — انقر لتفعيل' : 'Inactive — click to activate')}
                             className={`inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-hidden focus:ring-2 focus:ring-blue-500 ${s.isActive ? 'bg-green-500' : 'bg-gray-300'}`}>
                             <span className={`inline-block h-4 w-4 translate-x-0.5 rounded-full bg-white shadow-sm ${s.isActive ? 'translate-x-6' : 'translate-x-0.5'}`} />
                           </button>
                          </div>
                          <div className="text-xs text-gray-500 truncate">{s.email}</div>
                        </div>
                      </div>
                     {(canEdit || canDelete || canCreate) && (
                       <div className="flex items-center gap-1">
                         {canDelete && (
                           <input type="checkbox" aria-label={lang === 'ar' ? 'تحديد' : 'Select'}
                             checked={selectedIds.includes(s.id)}
                             onChange={() => toggleSelect(s.id)}
                             className="h-4 w-4 rounded border-gray-300 text-red-600 focus:ring-red-500" />
                         )}
                         {canEdit && (
                           <Button variant="ghost" size="icon" onClick={() => openEdit(s)} aria-label={lang === 'ar' ? `تعديل ${s.firstName}` : `Edit ${s.firstName}`} title={lang === 'ar' ? 'تعديل' : 'Edit'}>
                             <Pencil className="h-4 w-4" />
                           </Button>
                         )}
                         {canCreate && (
                           <Button variant="ghost" size="icon" onClick={() => openCopy(s)} aria-label={lang === 'ar' ? `نسخ ${s.firstName}` : `Copy ${s.firstName}`} title={lang === 'ar' ? 'نسخ' : 'Copy'}>
                             <Copy className="h-4 w-4" />
                           </Button>
                         )}
                         {canDelete && (
                           <Button variant="ghost" size="icon" onClick={() => { setDeleting(s); setShowDelete(true) }} aria-label={lang === 'ar' ? `حذف ${s.firstName}` : `Delete ${s.firstName}`} title={lang === 'ar' ? 'حذف' : 'Delete'}>
                             <Trash2 className="h-4 w-4" />
                           </Button>
                         )}
                       </div>
                     )}
                  </div>

                  <div className="mt-3">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium border ${badgeStyle.bg} ${badgeStyle.text} border-transparent`}>
                      {role?.displayName || (lang === 'ar' ? 'خادم' : 'Servant')}
                    </span>
                    <span className="text-xs text-gray-500 ms-1">{ROLE_BADGE[role?.name || 'servant']?.hierarchy || '—'}</span>
                    {s.gender && (
                      <span className={`ms-2 inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${s.gender === 'female' ? 'bg-pink-50 text-pink-700' : 'bg-blue-50 text-blue-700'}`}>
                        {lang === 'ar' ? (s.gender === 'female' ? 'أنثى' : 'ذكر') : s.gender === 'female' ? 'Female' : 'Male'}
                      </span>
                    )}
                    {meta.teachingGender && (
                      <span className="ms-2 inline-flex items-center rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-medium text-purple-700">
                        {lang === 'ar'
                          ? (meta.teachingGender === 'female' ? 'يعلّم إناث' : meta.teachingGender === 'male' ? 'يعلّم ذكور' : 'يعلّم الكل')
                          : (meta.teachingGender === 'female' ? 'Teaches Female' : meta.teachingGender === 'male' ? 'Teaches Male' : 'Teaches Both')}
                      </span>
                    )}
                    {assignmentLabel(meta) !== '—' && (
                      <span className="ms-2 inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">
                        {assignmentLabel(meta)}
                      </span>
                    )}
                  </div>

                  {(meta.teachingSubjects || []).length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {meta.teachingSubjects!.slice(0, 2).map(sub => {
                        const color = teachingColor(sub)
                        return (
                          <span key={sub} className={`text-xs px-1.5 py-0.5 rounded ${color ? '' : 'bg-blue-50 text-blue-700'}`} style={tintStyle(color)}>
                            {lang === 'ar' ? (TEACHING_SUBJECTS.find(t => t.value === sub)?.arabicLabel) || sub : (TEACHING_SUBJECTS.find(t => t.value === sub)?.label || sub)}
                          </span>
                        )
                      })}
                      {(meta.teachingSubjects!.length > 2) && (
                        <span className="text-xs text-gray-500">+{meta.teachingSubjects!.length - 2}</span>
                      )}
                    </div>
                  )}

                  <div className="mt-4 flex items-center gap-2 border-t border-gray-100 pt-3">
                    {s.phone ? (
                      <PhoneLink phone={s.phone} lang={lang} />
                    ) : (
                      <span className="text-sm text-gray-500">{lang === 'ar' ? 'لا يوجد رقم' : 'No phone'}</span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Create/Edit Modal */}
      <Modal open={showForm} onClose={handleCloseForm} title={
        editing ? (lang === 'ar' ? 'تعديل الخادم' : 'Edit Servant')
          : copyingFrom ? (lang === 'ar' ? 'نسخ من خادم' : 'Copy Servant')
          : (lang === 'ar' ? 'إضافة خادم جديد' : 'Add New Servant')
      } size="lg"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button variant="outline" onClick={handleCloseForm}
              >{lang === 'ar' ? 'إلغاء' : 'Cancel'}</Button>
            <Button onClick={handleSave} disabled={saving || !!emailError}
              >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editing ? (lang === 'ar' ? 'حفظ التغييرات' : 'Save Changes') : (lang === 'ar' ? 'إضافة خادم' : 'Add Servant')}
            </Button>
          </div>
        }>
        <div className="space-y-4">
          {formError && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700" role="alert">{formError}</div>
          )}

          {/* Photo */}
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-50 overflow-hidden border-2 border-dashed border-gray-300 shrink-0">
              {photoFile ? (
                <Image src={previewUrl || ''} alt="" width={64} height={64} className="h-16 w-16 object-cover"  />
              ) : editing?.avatarUrl ? (
                <Image src={editing.avatarUrl.startsWith('http') ? editing.avatarUrl : `${API_ORIGIN}${editing.avatarUrl}`} alt="" width={64} height={64} className="h-16 w-16 object-cover" priority  />
              ) : (
                <User className="h-6 w-6 text-gray-300" />
              )}
            </div>
            <div>
              <Button variant="outline" size="sm" type="button" onClick={() => photoInputRef.current?.click()}
                >
                <Upload className="h-3.5 w-3.5" /> {lang === 'ar' ? 'رفع صورة' : 'Upload Photo'}
              </Button>
              <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={e => {
                const file = e.target.files?.[0] || null
                setPhotoFile(file)
                if (file) {
                  if (previewUrl) URL.revokeObjectURL(previewUrl)
                  setPreviewUrl(URL.createObjectURL(file))
                }
              }} />
              <p className="text-xs text-gray-500 mt-1">{lang === 'ar' ? 'JPG، PNG. حد أقصى 5 ميجابايت' : 'JPG, PNG. Max 5MB'}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label={lang === 'ar' ? 'الاسم الأول' : 'First Name'} required value={form.firstName} onChange={e => updateField('firstName', e.target.value)} />
            <FormField label={lang === 'ar' ? 'الاسم الأخير' : 'Last Name'} required value={form.lastName} onChange={e => updateField('lastName', e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label={lang === 'ar' ? 'الاسم الأول (عربي)' : 'First Name (Arabic)'} value={form.firstNameAr} onChange={e => updateField('firstNameAr', e.target.value)} dir="rtl" className="arabic-text" />
            <FormField label={lang === 'ar' ? 'الاسم الأخير (عربي)' : 'Last Name (Arabic)'} value={form.lastNameAr} onChange={e => updateField('lastNameAr', e.target.value)} dir="rtl" className="arabic-text" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormField label={lang === 'ar' ? 'البريد الإلكتروني' : 'Email'} required type="email" value={form.email} onChange={e => updateField('email', e.target.value)} onBlur={() => setEmailError(validateEmail(form.email))} error={emailError} />
            </div>
            <FormField label={lang === 'ar' ? 'الهاتف' : 'Phone'} type="tel" value={form.phone} onChange={e => updateField('phone', e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'تاريخ الانضمام' : 'Date Joined'}</label>
              <DatePicker value={form.dateJoined} onChange={v => updateField('dateJoined', v)} />
              <p className="mt-1 text-xs text-gray-500">{lang === 'ar' ? 'يُستخدم لحساب سنوات الخدمة' : 'Used to calculate years of service'}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'تاريخ الميلاد' : 'Date of Birth'}</label>
              <DatePicker value={form.dateOfBirth} onChange={v => updateField('dateOfBirth', v)} max={new Date().toISOString().split('T')[0]} />
            </div>
          </div>
          <div role="group" aria-label="Gender">
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'الجنس *' : 'Gender *'}</label>
            <div className="flex gap-2">
              {(['female', 'male'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => updateField('gender', g)}
                  className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                    form.gender === g ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-700 hover:border-blue-400'
                  }`}
                >
                  {lang === 'ar' ? (g === 'female' ? 'أنثى' : 'ذكر') : g === 'female' ? 'Female' : 'Male'}
                </button>
              ))}
            </div>
          </div>
          <div role="group" aria-label="Teaching Gender">
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'جنس التعليم' : 'Teaching Gender'}</label>
            <div className="flex gap-2">
              {(['male', 'female', 'both'] as const).map((tg) => (
                <button
                  key={tg}
                  type="button"
                  onClick={() => updateField('teachingGender', tg)}
                  className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                    form.teachingGender === tg ? 'border-purple-600 bg-purple-600 text-white' : 'border-gray-300 bg-white text-gray-700 hover:border-purple-400'
                  }`}
                >
                  {lang === 'ar' ? (tg === 'female' ? 'إناث' : tg === 'male' ? 'ذكور' : 'كلاهما') : tg === 'female' ? 'Female' : tg === 'male' ? 'Male' : 'Both'}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-500">{lang === 'ar' ? 'يحدد جنس الطلاب المتصلين بهذا الخادم' : 'Determines which student genders are connected to this servant'}</p>
          </div>
          {!editing && (
            <FormField label={lang === 'ar' ? 'كلمة المرور' : 'Password'} type="password" value={form.password} onChange={e => updateField('password', e.target.value)} hint={lang === 'ar' ? 'اتركه فارغاً لاستخدام كلمة المرور الافتراضية: Password123!' : 'Leave blank to use the default password: Password123!'} placeholder={lang === 'ar' ? 'أدخل كلمة مرور' : 'Enter a password'} />
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'الدور' : 'Role'}</label>
            <select value={form.roleName} onChange={e => updateField('roleName', e.target.value)}
              className="block w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
              {roleOptions.map(r => (
                <option key={r.name} value={r.name}>{r.displayName}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'المرحلة الدراسية' : 'Grade'}</label>
              <select aria-label={lang === 'ar' ? 'المرحلة الدراسية' : 'Grade'} value={form.grade} onChange={e => selectGrade(e.target.value)}
                className="block w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
                <option value="">{lang === 'ar' ? 'اختر مرحلة...' : 'Select grade...'}</option>
                {gradeOptions.map(g => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'المستوى' : 'Level'}</label>
              <select value={form.levelId} onChange={e => { updateField('levelId', e.target.value); setForm(prev => ({ ...prev, groupId: '' })) }}
                className="block w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500">
                <option value="">{lang === 'ar' ? 'اختر مستوى...' : 'Select level...'}</option>
                {levels.filter(l => l.status !== 'inactive').map(l => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'المجموعة' : 'Group'}</label>
              <select aria-label={lang === 'ar' ? 'المجموعة' : 'Group'} value={form.groupId} onChange={e => updateField('groupId', e.target.value)}
                className="block w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm focus:border-gold-500 focus:outline-hidden focus:ring-1 focus:ring-blue-500 disabled:opacity-50">
                <option value="">{lang === 'ar' ? 'اختر مجموعة...' : 'Select group...'}</option>
                {formGroups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Teaching Subjects */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">{lang === 'ar' ? 'المواد الدراسية' : 'Teaching Subjects'}</label>
            <div className="flex flex-wrap gap-3">
              {TEACHING_SUBJECTS.map(sub => (
                <label key={sub.value} className="flex items-center gap-2 rounded-lg border border-gray-200 px-3.5 py-2.5 cursor-pointer hover:bg-gray-50 active:bg-gray-100 has-checked:border-gold-500 has-checked:bg-blue-50 transition-colors">
                  <input type="checkbox" checked={form.teachingSubjects.includes(sub.value)}
                    onChange={() => toggleSubject(sub.value)}
                    className="h-4 w-4 rounded border-gray-300 text-blue-700 focus:ring-blue-500" />
                  <span className="text-sm text-gray-700">{lang === 'ar' ? sub.arabicLabel : sub.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-sm">
            <p className="mb-2 font-semibold text-gray-900">{lang === 'ar' ? 'الكنيسة والمدرسة' : 'Church & School'}</p>
            <div className="flex flex-col gap-1 text-gray-600">
              {schoolIdentity?.churchName && <p>🏛️ {schoolIdentity.churchName}</p>}
              {schoolIdentity?.name && <p>🏫 {schoolIdentity.name}</p>}
            </div>
            <p className="mt-1 text-xs text-gray-500">{lang === 'ar' ? 'يتم تعيين الخادم تلقائيًا لكنيسته ومدرسته' : 'Servant is automatically linked to their church and school'}</p>
          </div>
        </div>
      </Modal>

      {/* Import Modal */}
      <Modal open={showImport} onClose={() => { if (!importing) { setShowImport(false); setImportRows([]); setImportFileError('') } }}
        title={lang === 'ar' ? 'استيراد الخدام' : 'Import Servants'}
        size="lg"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button variant="outline" onClick={() => { setShowImport(false); setImportRows([]); setImportFileError('') }} disabled={importing}>
              {lang === 'ar' ? 'إلغاء' : 'Cancel'}
            </Button>
            <Button onClick={runImport} disabled={importing || importRows.filter((r) => r._valid).length === 0}>
              {importing && <Loader2 className="h-4 w-4 animate-spin" />}
              {lang === 'ar' ? 'استيراد' : 'Import'}
            </Button>
          </div>
        }>
        <div className="space-y-4">
          <Button variant="outline" size="sm" onClick={downloadTemplate}>
            {lang === 'ar' ? 'تحميل القالب' : 'Download template'}
          </Button>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">{lang === 'ar' ? 'ملف CSV' : 'CSV file'}</label>
            <input type="file" accept=".csv,text/csv" aria-label={lang === 'ar' ? 'ملف CSV' : 'CSV file'} onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) onImportFile(file)
            }} />
            <p className="mt-1 text-xs text-gray-500">{lang === 'ar' ? 'استخدم القالب أعلاه لتنسيق البيانات.' : 'Use the template above for the expected format.'}</p>
          </div>

          {importFileError && (
            <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700" role="alert">{importFileError}</div>
          )}

          {importRows.length > 0 && (
            <div className="overflow-x-auto border border-gray-200 rounded-lg">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-start text-xs font-medium uppercase tracking-wider text-gray-500">
                    <th className="px-4 py-2 text-start">{lang === 'ar' ? 'الاسم' : 'Name'}</th>
                    <th className="px-4 py-2 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="px-4 py-2 text-start">{lang === 'ar' ? 'السبب' : 'Reason'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {importRows.map((r, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 text-gray-900">{r.firstName} {r.lastName}</td>
                      <td className="px-4 py-2">
                        {r._valid
                          ? <span className="text-green-700">{lang === 'ar' ? 'صالح' : 'Valid'}</span>
                          : <span className="text-red-600">{lang === 'ar' ? 'غير صالح' : 'Invalid'}</span>}
                      </td>
                      <td className="px-4 py-2 text-gray-500">{r._error || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs text-gray-500">
            {lang === 'ar' ? `${importRows.filter((r) => r._valid).length} صالح، ${importRows.filter((r) => !r._valid).length} غير صالح` : `${importRows.filter((r) => r._valid).length} valid, ${importRows.filter((r) => !r._valid).length} invalid`}
          </p>
        </div>
      </Modal>

      {/* Discard changes confirmation */}
      <ConfirmDialog
        open={showDiscardConfirm}
        onClose={() => setShowDiscardConfirm(false)}
        onConfirm={() => { setShowDiscardConfirm(false); revokePhoto(); setShowForm(false) }}
        title={lang === 'ar' ? 'تجاهل التغييرات' : 'Discard changes?'}
        message={lang === 'ar' ? 'لديك تغييرات غير محفوظة. هل تريد تجاهلها؟' : 'You have unsaved changes. Discard them?'}
        confirmLabel={lang === 'ar' ? 'تجاهل' : 'Discard'}
        cancelLabel={lang === 'ar' ? 'استمر في التعديل' : 'Keep editing'}
        variant="warning"
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={showDelete}
        onClose={() => setShowDelete(false)}
        onConfirm={handleDelete}
        title={lang === 'ar' ? 'إزالة الخادم' : 'Remove Servant'}
        message={deleting ? (lang === 'ar' ? `هل أنت متأكد من إزالة ${deleting.firstName} ${deleting.lastName} من الخدام؟ لا يمكن التراجع عن هذا الإجراء.` : `Are you sure you want to remove ${deleting.firstName} ${deleting.lastName} from the servants? This action cannot be undone.`) : ''}
      />

      {/* Bulk Delete Confirmation */}
      <ConfirmDialog
        open={showBulkDelete}
        onClose={() => setShowBulkDelete(false)}
        onConfirm={handleBulkDelete}
        title={lang === 'ar' ? 'حذف الخدام المحددين' : 'Remove selected servants'}
        message={lang === 'ar' ? `سيتم حذف ${selectedIds.length} من الخدام. لا يمكن التراجع عن هذا الإجراء.` : `${selectedIds.length} servants will be removed. This cannot be undone.`}
        confirmLabel={lang === 'ar' ? 'حذف' : 'Delete'}
      />
    </div>
  )
}
