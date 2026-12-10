'use client'
import { useState, useEffect, useCallback, useRef, useMemo, useOptimistic, startTransition } from 'react'
import { useSearchParams } from 'next/navigation'
import { Download, Upload, Plus, X, AlertCircle, RefreshCw, Star, Search, Copy, ChevronDown, FileSpreadsheet, FileText } from 'lucide-react'
import { exportStudentsXlsx, exportStudentsPdf } from '@/lib/export-students'
import { ErrorBoundary } from '@/components/ui/error-boundary'
import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { useLanguage } from '@/lib/use-language'
import { usePermission } from '@/lib/use-permission'
import { http } from '@/lib/http-client'
import { useMySchoolQuery } from '@/lib/use-my-school'
import { getSchoolId } from '@/lib/school'
import { SERVANT_ROLES } from '@/lib/roles'
import { fetchActiveGrades, type GradeItem } from '@/lib/grades'
import { StudentStats }       from './_components/student-stats'
import { StudentFilters }     from './_components/student-filters'
import { StudentBulkToolbar } from './_components/student-bulk-toolbar'
import { StudentTable }       from './_components/student-table'
import { StudentFormModal }   from './_components/student-form-modal'
import { StudentDetailModal } from './_components/student-detail-modal'
import { StudentDeleteModal } from './_components/student-delete-modal'
import { StudentImportModal } from './_components/student-import-modal'
import { StudentBulkModals }  from './_components/student-bulk-modals'
import { StudentAssignServantModal } from './_components/student-assign-servant-modal'
import { StudentDuplicatesModal } from './_components/student-duplicates-modal'
import { AssignedServants, type Servant } from './_components/assigned-servants'
import { type Student, type Group, type ChurchItem, type PaginatedResponse, type StudentStats as StatsType, getStudentCompleteness } from './_components/student-types'
import { useStudentFavorites } from './_components/use-student-favorites'

type BulkModal = 'delete'|'status'|'level'|'grade'
type LevelOption = { id: string; name: string; number: number; status?: string }

export default function StudentsClient() {
  const { toast } = useToast()
  const lang = useLanguage()
  const { can } = usePermission()
  const { favorites, toggleFavorite, isFavorite } = useStudentFavorites()
  // Only changes (and so only refetches) while the Favorites filter is on.
  const favoritesKey = favorites.slice(0,200).join(',')
  // Data
  const [students, setStudents]     = useState<Student[]>([])
  const [optimisticStudents, addOptimisticStudent] = useOptimistic(students,
    (state, action: {type:'add';student:Student}|{type:'remove';id:string}) =>
      action.type==='add'?[...state,action.student]:state.filter(s=>s.id!==action.id))
  const [pagination, setPagination] = useState({page:1,limit:20,total:0,totalPages:0})
  const [pageSize, setPageSize]     = useState(20)
  const [loading, setLoading]       = useState(true)
  const [fetchError, setFetchError] = useState(false)
  // Filters
  const [search, setSearch]           = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  // Deep link: ?levelId=<id> (from the Reports level/group comparison).
  const [filterLevel, setFilterLevel] = useState(useSearchParams()?.get('levelId') ?? '')
  const [filterGroup, setFilterGroup] = useState('')
  const [filterStatus, setFilterStatus] = useState('')
  const [filterChurch, setFilterChurch] = useState('')
  const [filterGrade, setFilterGrade]   = useState('')
  const [filterGender, setFilterGender] = useState('')
  // Deep link: ?engagement=at_risk (from the dashboard / Priest Pulse "students at risk" cards).
  const [filterEngagement, setFilterEngagement] = useState<''|'at_risk'>(useSearchParams()?.get('engagement')==='at_risk'?'at_risk':'')
  // Deep link: ?dataGap=photo|parent|grade (from Reports > Data quality).
  const [filterDataGap, setFilterDataGap] = useState<''|'photo'|'parent'|'grade'>(((g)=>g==='photo'||g==='parent'||g==='grade'?g:'')(useSearchParams()?.get('dataGap')))
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false)
  const [showMyStudentsOnly, setShowMyStudentsOnly] = useState(false)
  const [showIncompleteOnly, setShowIncompleteOnly] = useState(false)
  const [currentUserId, setCurrentUserId] = useState('')
  const activeFavoritesKey = showFavoritesOnly ? favoritesKey : ''
  // Sort
  const [sortKey, setSortKey] = useState('')
  const [sortDir, setSortDir] = useState<'asc'|'desc'>('asc')
  // Reference data
  const [levels, setLevels]             = useState<LevelOption[]>([])
  const [allGroups, setAllGroups]       = useState<Group[]>([])
  const [churches, setChurches]         = useState<ChurchItem[]>([])
  const [defaultChurch, setDefaultChurch] = useState<{ id?: string; name: string } | null>(null)
  const [schoolChurch, setSchoolChurch] = useState<{ id: string; name: string } | null>(null)
  const [gradeOptions, setGradeOptions] = useState<GradeItem[]>([])
  const [studentStats, setStudentStats] = useState<StatsType|null>(null)
  const [statsLoading, setStatsLoading] = useState(true)
  // Servants
  const [assignedServants, setAssignedServants]     = useState<Servant[]>([])
  const [servantsLoading, setServantsLoading]       = useState(false)
  const [showAssignedServants, setShowAssignedServants] = useState(true)
  // Selection
  const [selectedIds, setSelectedIds]   = useState<Set<string>>(new Set())
  const lastClickedRef                  = useRef<string|null>(null)
  // Modals
  const [selectedStudent, setSelectedStudent] = useState<Student|null>(null)
  const [showForm, setShowForm]   = useState(false)
  const [showDetail, setShowDetail] = useState(false)
  const [showDelete, setShowDelete] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [bulkOpen, setBulkOpen]   = useState<Record<BulkModal,boolean>>({delete:false,status:false,level:false,grade:false})
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState('')
  const [showAssignServant, setShowAssignServant] = useState(false)
  const [showDuplicates, setShowDuplicates] = useState(false)

  // Derived
  const activeLevels     = useMemo(()=>levels.filter(l=>l.status!=='inactive'),[levels])
  const filterGroups     = allGroups
  const hasActiveFilters = !!(filterEngagement||search||filterLevel||filterGroup||filterStatus||(filterChurch&&filterChurch!==defaultChurch?.name)||filterGrade||filterGender||showFavoritesOnly||showMyStudentsOnly||showIncompleteOnly||filterDataGap)
  const levelNameMap     = useMemo(()=>{const m:Record<string,string>={};for(const l of activeLevels)m[l.id]=l.name;return m},[activeLevels])
  // Favorites / Incomplete are applied in fetchStudents so totals and paging stay truthful.
  const sortedStudents   = optimisticStudents
  const allSelected      = sortedStudents.length>0&&sortedStudents.every(s=>selectedIds.has(s.id))
  const filterParams = useCallback(():Record<string,string>=>{
    const params:Record<string,string>={schoolId:getSchoolId()}
    if(sortKey){params.sortBy=sortKey;params.sortDir=sortDir}
    if(debouncedSearch)params.search=debouncedSearch; if(filterLevel)params.levelId=filterLevel; if(filterGroup)params.groupId=filterGroup
    if(filterStatus)params.status=filterStatus; if(filterChurch)params.churchName=filterChurch; if(filterGrade)params.gradeId=filterGrade; if(filterGender)params.gender=filterGender
    if(showMyStudentsOnly && currentUserId) params.assignedServantId = currentUserId
    if(showFavoritesOnly) params.ids = activeFavoritesKey
    if(filterEngagement) params.engagementStatus = filterEngagement
    if(filterDataGap) params.dataGap = filterDataGap
    return params
  },[debouncedSearch,filterLevel,filterGroup,filterStatus,filterChurch,filterGrade,filterGender,sortKey,sortDir,showMyStudentsOnly,currentUserId,showFavoritesOnly,activeFavoritesKey,filterEngagement,filterDataGap])

  // Every page of the current filter set (used by export and by the Incomplete filter, which the API can't express).
  const fetchEveryPage = useCallback(async(params:Record<string,string>)=>{
    const baseParams={...params,limit:'100'}
    const firstPage=await http.get<PaginatedResponse>('/students',{...baseParams,page:'1'})
    const all=[...firstPage.data]
    const totalPages=firstPage.pagination.totalPages
    if(totalPages>1){
      const remaining=Array.from({length:totalPages-1},(_,i)=>i+2)
      const batchSize=5
      for(let i=0;i<remaining.length;i+=batchSize){
        const batch=remaining.slice(i,i+batchSize)
        const results=await Promise.all(batch.map(page=>http.get<PaginatedResponse>('/students',{...baseParams,page:String(page)})))
        results.forEach(r=>all.push(...r.data))
      }
    }
    return all
  },[])

  const incompleteRowsRef = useRef<Student[]|null>(null)
  const fetchStudents = useCallback(async(page=1, reusePages=false):Promise<Student[]|null>=>{
    setLoading(true)
    let loaded:Student[]|null=null
    try{
      if(showFavoritesOnly&&!activeFavoritesKey){
        setStudents([]); setPagination({page:1,limit:pageSize,total:0,totalPages:0}); setFetchError(false); setLoading(false); return null
      }
      const params=filterParams()
      if(showIncompleteOnly){
        if(!reusePages||!incompleteRowsRef.current) incompleteRowsRef.current=(await fetchEveryPage(params)).filter(s=>!getStudentCompleteness(s).complete)
        const rows=incompleteRowsRef.current
        const totalPages=Math.max(1,Math.ceil(rows.length/pageSize))
        const safePage=Math.min(page,totalPages)
        loaded=rows.slice((safePage-1)*pageSize,safePage*pageSize)
        setStudents(loaded)
        setPagination({page:safePage,limit:pageSize,total:rows.length,totalPages:rows.length?totalPages:0})
      }else{
        const data=await http.get<PaginatedResponse>('/students',{page:String(page),limit:String(pageSize),...params})
        loaded=data.data
        setStudents(data.data); setPagination(data.pagination)
      }
      setFetchError(false)
    }catch{setFetchError(true)}
    setLoading(false)
    return loaded
  },[filterParams,pageSize,showIncompleteOnly,showFavoritesOnly,activeFavoritesKey,fetchEveryPage])

  const detailIndex      = useMemo(()=>selectedStudent?sortedStudents.findIndex(s=>s.id===selectedStudent.id):-1,[sortedStudents,selectedStudent])
  // Prev/next in the detail dialog. Walks the visible list; at a page edge it loads the adjacent page.
  // Every list (filters, favorites, incomplete) is paged, so position and edges come from `pagination`.
  const [navBusy, setNavBusy]  = useState(false)
  const lastNavRef             = useRef<{index:number;total:number;canPrev:boolean;canNext:boolean}|null>(null)
  if(detailIndex>=0&&!navBusy){
    lastNavRef.current={
      index:(pagination.page-1)*pagination.limit+detailIndex+1, total:pagination.total,
      canPrev:detailIndex>0||pagination.page>1,
      canNext:detailIndex<sortedStudents.length-1||pagination.page<pagination.totalPages,
    }
  }
  else if(detailIndex<0&&!navBusy)lastNavRef.current=null
  const detailNav=lastNavRef.current
  const goAdjacent=async(dir:1|-1)=>{
    if(navBusy||detailIndex<0)return
    const target=sortedStudents[detailIndex+dir]
    if(target){setSelectedStudent(target);return}
    const nextPage=pagination.page+dir
    if(nextPage<1||nextPage>pagination.totalPages)return
    setNavBusy(true)
    const rows=await fetchStudents(nextPage,true)
    setNavBusy(false)
    if(rows&&rows.length)setSelectedStudent(dir===1?rows[0]:rows[rows.length-1])
  }

  // M10: stats are refetched whenever the roster changes (add/edit/delete/import) or filters change
  const fetchStats = useCallback(()=>{
    const params:Record<string,string>={schoolId:getSchoolId()}
    if(filterLevel)params.levelId=filterLevel
    if(filterGroup)params.groupId=filterGroup
    if(filterStatus)params.status=filterStatus
    if(filterChurch)params.churchName=filterChurch
    if(filterGrade)params.gradeId=filterGrade
    if(filterGender)params.gender=filterGender
    if(debouncedSearch)params.search=debouncedSearch
    if(showMyStudentsOnly && currentUserId) params.assignedServantId = currentUserId
    http.get<StatsType>('/students/stats',params).then(setStudentStats).catch(console.error).finally(()=>setStatsLoading(false))
  },[filterLevel,filterGroup,filterStatus,filterChurch,filterGrade,filterGender,debouncedSearch,showMyStudentsOnly,currentUserId])

  useEffect(()=>{const t=setTimeout(()=>setDebouncedSearch(search),300);return ()=>clearTimeout(t)},[search])
  useEffect(()=>{fetchStudents(1)},[fetchStudents])
  useEffect(()=>{fetchStats()},[fetchStats])
  useEffect(()=>{setSelectedIds(new Set())},[debouncedSearch,filterLevel,filterGroup,filterStatus,filterChurch,filterGrade,filterGender,showFavoritesOnly,showMyStudentsOnly,showIncompleteOnly,filterEngagement,filterDataGap,sortKey,sortDir,pageSize])
  // Deep link: ?groupId=<id> (e.g. from the servant dashboard My Groups)
  // wins once on init; later level changes reset the group as before.
  const urlGroupId = useSearchParams()?.get('groupId') ?? null
  const urlLevelId = useSearchParams()?.get('levelId') ?? null
  const urlGroupConsumed = useRef(false)
  useEffect(()=>{
    if(urlGroupId && !urlGroupConsumed.current){urlGroupConsumed.current=true;return}
    setFilterGroup('')
  },[filterLevel])
  const mySchool=useMySchoolQuery<{church?:{id:string;name:string}}>()
  useEffect(()=>{
    const s=mySchool.data
    if(s?.church?.name){setFilterChurch(s.church.name);setDefaultChurch({id:s.church.id,name:s.church.name});setSchoolChurch({id:s.church.id,name:s.church.name})}
  },[mySchool.data])
  useEffect(()=>{if(mySchool.error)console.error(mySchool.error)},[mySchool.error])
  useEffect(()=>{
    http.get<LevelOption[]>('/curriculum/levels',{schoolId:getSchoolId()}).then(d=>setLevels(d)).catch(console.error)
    http.get<Group[]>('/students/groups/all',{schoolId:getSchoolId()}).then(d=>setAllGroups(d.filter(g=>g.status!=='inactive'))).catch(console.error)
    // Servants get 403 here (admin-only endpoint) — expected. The school-church
    // seeding in the form covers them, so stay silent instead of log-spamming.
    http.get<ChurchItem[]>('/churches').then(d=>setChurches(d.filter(c=>c.isActive!==false))).catch(()=>setChurches([]))
    fetchActiveGrades().then(setGradeOptions).catch(console.error)
    fetchStats()
  },[])
  useEffect(()=>{
    // Auto-filter for servants/group leaders/level leaders based on their assignments (runs once)
    try{
      const stored=localStorage.getItem('user')
      if(stored){
        const u=JSON.parse(stored)
        setCurrentUserId(u.id)
        const isServant=u.roles?.some((r:string)=>SERVANT_ROLES.includes(r))
        if(urlGroupId||urlLevelId){if(urlGroupId)setFilterGroup(urlGroupId)}
        else if(isServant&&u.metadata){
          if(u.metadata.levelId)setFilterLevel(u.metadata.levelId)
          if(u.metadata.groupId)setFilterGroup(u.metadata.groupId)
        }
      }
    }catch{}
  },[])
  useEffect(()=>{
    if(!filterLevel||!filterGroup){setAssignedServants([]);return}
    setServantsLoading(true)
    http.get<Servant[]>('/users',{schoolId:getSchoolId(),roleIn:'servant,group_leader,level_leader',groupId:filterGroup,levelId:filterLevel}).then(setAssignedServants).catch(()=>setAssignedServants([])).finally(()=>setServantsLoading(false))
  },[filterLevel,filterGroup])
  useEffect(()=>{
    const fn=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){
        // Close only the topmost layer; the modals handle their own nested overlays.
        if(previewPhotoUrl){setPreviewPhotoUrl('');return}
        if(bulkOpen.delete||bulkOpen.status||bulkOpen.level||bulkOpen.grade){setBulkOpen({delete:false,status:false,level:false,grade:false});return}
        if(showDelete){setShowDelete(false);return}
        if(showAssignServant){setShowAssignServant(false);return}
        if(showDuplicates){setShowDuplicates(false);return}
        if(showImport){setShowImport(false);return}
        if(showForm){setShowForm(false);return}
        if(showDetail){setShowDetail(false)}
        return
      }
      // Alt-based so we don't fight the browser's own Ctrl+N / Ctrl+E; ignored while typing.
      const el=e.target as HTMLElement|null
      if(el&&(el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT'||el.isContentEditable))return
      if(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key.toLowerCase()==='n'){e.preventDefault();if(!showForm&&can('student:create'))openCreate()}
      if(e.altKey&&!e.ctrlKey&&!e.metaKey&&e.key.toLowerCase()==='e'&&selectedIds.size===1){e.preventDefault();const s=optimisticStudents.find(st=>selectedIds.has(st.id));if(s&&!showForm&&can('student:edit'))openEdit(s)}
    }
    window.addEventListener('keydown',fn); return ()=>window.removeEventListener('keydown',fn)
  },[showForm,showDetail,showDelete,showImport,showAssignServant,showDuplicates,bulkOpen,previewPhotoUrl,selectedIds,optimisticStudents,can])

  const clearFilters = ()=>{setSearch('');setFilterLevel('');setFilterGroup('');setFilterStatus('');setFilterChurch('');setFilterGrade('');setFilterGender('');setShowFavoritesOnly(false);setShowMyStudentsOnly(false);setShowIncompleteOnly(false);setFilterEngagement('');setFilterDataGap('')}
  const toggleSort   = (k:string)=>{if(k==='phone')return;if(sortKey===k)setSortDir(d=>d==='asc'?'desc':'asc');else{setSortKey(k);setSortDir('asc')}}
  const toggleAll    = ()=>setSelectedIds(allSelected?new Set():new Set(sortedStudents.map(s=>s.id)))
  const toggleId     = (id:string,shiftKey?:boolean)=>{
    if(shiftKey&&lastClickedRef.current&&lastClickedRef.current!==id){
      const idxs=sortedStudents.map(s=>s.id);const[from,to]=[idxs.indexOf(lastClickedRef.current),idxs.indexOf(id)]
      if(from!==-1&&to!==-1){const[s,e]=from<to?[from,to]:[to,from];const next=new Set(selectedIds);idxs.slice(s,e+1).forEach(r=>next.add(r));setSelectedIds(next);lastClickedRef.current=id;return}
    }
    lastClickedRef.current=id;const next=new Set(selectedIds);if(next.has(id))next.delete(id);else next.add(id);setSelectedIds(next)
  }
  const openCreate = ()=>{setSelectedStudent(null);setShowForm(true)}
  const openEdit   = (s:Student)=>{setSelectedStudent(s);setShowForm(true)}
  const openDetail = (s:Student)=>{setSelectedStudent(s);setShowDetail(true)}
  const openDelete = (s:Student)=>{setSelectedStudent(s);setShowDelete(true)}
  // Deep link: ?studentId=<id> (e.g. from attendance) opens the student record directly
  const deepStudentId = useSearchParams()?.get('studentId') ?? null
  const deepOpenedRef = useRef<string|null>(null)
  useEffect(()=>{
    if(!deepStudentId||deepOpenedRef.current===deepStudentId)return
    const found = students.find(s=>s.id===deepStudentId)
    if(found){deepOpenedRef.current=deepStudentId;openDetail(found);return}
    if(loading)return
    http.get<Student>(`/students/${deepStudentId}`,{schoolId:getSchoolId()})
      .then(s=>{if(s?.id){deepOpenedRef.current=deepStudentId;openDetail(s)}})
      .catch(()=>{})
     
  },[deepStudentId,students,loading])
  const handleDelete = async()=>{
    if(!selectedStudent)return
    startTransition(()=>addOptimisticStudent({type:'remove',id:selectedStudent.id})); setShowDelete(false)
    try{
      await http.delete(`/students/${selectedStudent.id}`,{schoolId:getSchoolId()})
      // M11: deleting the last row of the last page should step back a page
      const remaining = pagination.total - 1
      const targetPage = remaining > 0 && remaining <= (pagination.page - 1) * pageSize ? pagination.page - 1 : pagination.page
      fetchStudents(targetPage); fetchStats()
      toast('success',lang==='ar'?'تم حذف الطالب':'Student deleted')
    }
    catch{toast('error',lang==='ar'?'فشل الحذف':'Delete failed');fetchStudents(pagination.page)}
  }
  const [exportMenuOpen,setExportMenuOpen]=useState(false)
  const exportMenuRef=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const handler=(e:MouseEvent)=>{if(exportMenuRef.current&&!exportMenuRef.current.contains(e.target as Node))setExportMenuOpen(false)}
    document.addEventListener('mousedown',handler)
    return ()=>document.removeEventListener('mousedown',handler)
  },[])

  const fetchAllStudents=async()=>{
    const all=await fetchEveryPage(filterParams())
    return showIncompleteOnly?all.filter(s=>!getStudentCompleteness(s).complete):all
  }

  const handleExport=async(format:'xlsx'|'pdf')=>{
    setExportMenuOpen(false)
    try{
      const all=await fetchAllStudents()
      if(format==='xlsx') await exportStudentsXlsx(all,lang,hasActiveFilters)
      else await exportStudentsPdf(all,lang,hasActiveFilters)
      toast('success',lang==='ar'?'تم التصدير بنجاح':'Export completed')
    }catch(err){console.error('Export failed',err);toast('error',lang==='ar'?'فشل التصدير':'Export failed')}
  }
  const t=(en:string,ar:string)=>lang==='ar'?ar:en

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('Students','الطلاب')}</h1>
          <p className="text-sm text-gray-500">{pagination.total} {t('students enrolled','طالب مسجل')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {can('student:edit')&&<Button variant="outline" size="sm" onClick={()=>setShowDuplicates(true)} title={t('Find duplicate students','البحث عن طلاب مكررين')}><Copy className="h-4 w-4"/><span className="hidden sm:inline">{t('Duplicates','مكررون')}</span></Button>}
          {can('student:export')&&<div className="relative" ref={exportMenuRef}>
            <Button variant="outline" size="sm" onClick={()=>setExportMenuOpen(!exportMenuOpen)}><Download className="h-4 w-4"/>{t('Export','تصدير')}<ChevronDown className="h-3 w-3 ms-1"/></Button>
            {exportMenuOpen&&<div className="absolute right-0 top-full mt-1 w-44 rounded-md border bg-white shadow-lg z-50">
              <button className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-gray-100" onClick={()=>handleExport('xlsx')}><FileSpreadsheet className="h-4 w-4 text-green-600"/>{t('Export XLSX','تصدير XLSX')}</button>
              <button className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-gray-100" onClick={()=>handleExport('pdf')}><FileText className="h-4 w-4 text-red-600"/>{t('Export PDF','تصدير PDF')}</button>
            </div>}
          </div>}
          {can('student:import')&&<Button variant="outline" size="sm" onClick={()=>setShowImport(true)}><Upload className="h-4 w-4"/>{t('Import','استيراد')}</Button>}
          {can('student:create')&&<Button size="sm" onClick={openCreate} title={t('Add Student (Alt+N)','إضافة طالب (Alt+N)')}><Plus className="h-4 w-4"/>{t('Add Student','إضافة طالب')}</Button>}
        </div>
      </div>

      <StudentStats stats={studentStats} loading={statsLoading} lang={lang} onGradeClick={name=>{const gr=gradeOptions.find(o=>o.name===name);if(gr)setFilterGrade(gr.id)}} onStatusClick={s=>setFilterStatus(s)}/>

      {filterEngagement==='at_risk'&&(
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <span><strong>{lang==='ar'?'طلاب في خطر':'Students at risk'}</strong>{' · '}{lang==='ar'?'غابوا عن 3 حصص متتالية أو أكثر':'missed 3 or more class sessions in a row'}</span>
          <button type="button" onClick={()=>setFilterEngagement('')} className="min-h-[44px] rounded-lg px-3 font-medium underline hover:bg-red-100 sm:min-h-0 sm:py-1">{lang==='ar'?'عرض كل الطلاب':'Show all students'}</button>
        </div>
      )}

      {filterDataGap&&(
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span><strong>{lang==='ar'?'بيانات ناقصة':'Missing details'}</strong>{' · '}{filterDataGap==='photo'?(lang==='ar'?'بدون صورة':'no photo'):filterDataGap==='parent'?(lang==='ar'?'بدون وسيلة اتصال بولي الأمر':'no parent contact'):(lang==='ar'?'بدون صف دراسي':'no school grade')}</span>
          <button type="button" onClick={()=>setFilterDataGap('')} className="min-h-[44px] rounded-lg px-3 font-medium underline hover:bg-amber-100 sm:min-h-0 sm:py-1">{lang==='ar'?'عرض كل الطلاب':'Show all students'}</button>
        </div>
      )}

      <StudentFilters
        search={search} onSearchChange={setSearch} isSearching={search !== debouncedSearch}
        filterLevel={filterLevel} onLevelChange={setFilterLevel} filterGroup={filterGroup} onGroupChange={setFilterGroup}
        filterStatus={filterStatus} onStatusChange={setFilterStatus} filterChurch={filterChurch} onChurchChange={setFilterChurch}
        filterGrade={filterGrade} onGradeChange={setFilterGrade} filterGender={filterGender} onGenderChange={setFilterGender}
        activeLevels={activeLevels} filterGroups={filterGroups} gradeOptions={gradeOptions} churches={churches}
        hasActiveFilters={hasActiveFilters} onClearFilters={clearFilters} lang={lang}
        showFavoritesOnly={showFavoritesOnly} onFavoritesToggle={() => setShowFavoritesOnly(!showFavoritesOnly)} favorites={favorites}
        showMyStudentsOnly={showMyStudentsOnly} onMyStudentsToggle={() => setShowMyStudentsOnly(!showMyStudentsOnly)}
        showIncompleteOnly={showIncompleteOnly} onIncompleteToggle={() => setShowIncompleteOnly(!showIncompleteOnly)}/>

      {selectedIds.size>0&&<StudentBulkToolbar
        selectedCount={selectedIds.size}
        onDelete={()=>setBulkOpen(b=>({...b,delete:true}))} onChangeStatus={()=>setBulkOpen(b=>({...b,status:true}))}
        onChangeLevel={()=>setBulkOpen(b=>({...b,level:true}))} onChangeGrade={()=>setBulkOpen(b=>({...b,grade:true}))}
        onAssignServant={()=>setShowAssignServant(true)}
        onExport={async()=>{
          const selectedStudents = sortedStudents.filter(s=>selectedIds.has(s.id))
          try{
            await exportStudentsXlsx(selectedStudents,lang,true)
            toast('success', lang==='ar'?'تم تصدير الطلاب بنجاح':'Students exported successfully')
          }catch(err){console.error('Bulk export failed',err);toast('error',lang==='ar'?'فشل التصدير':'Export failed')}
        }}
        onClear={()=>setSelectedIds(new Set())} lang={lang}/>}

      <ErrorBoundary fallback={<div role="alert" className="flex flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50 px-6 py-16 text-center"><AlertCircle className="h-10 w-10 text-red-300 mb-3"/><p className="text-sm font-medium text-red-700">{t('Something went wrong','حدث خطأ ما')}</p><Button variant="ghost" size="sm" onClick={()=>fetchStudents(pagination.page)} className="mt-3"><RefreshCw className="h-3.5 w-3.5"/> {t('Retry','إعادة المحاولة')}</Button></div>}>
      <StudentTable
        students={sortedStudents} loading={loading} fetchError={fetchError}
        selectedIds={selectedIds} allSelected={allSelected} toggleId={toggleId} toggleAll={toggleAll}
        sortKey={sortKey} sortDir={sortDir} toggleSort={toggleSort}
        onView={openDetail} onEdit={openEdit} onDelete={openDelete} onRetry={()=>fetchStudents(1)}
        hasActiveFilters={hasActiveFilters} onClearFilters={clearFilters} onOpenCreate={openCreate}
        pagination={pagination} onPageChange={p=>{setSelectedIds(new Set());fetchStudents(p,true)}}
        pageSize={pageSize} onPageSizeChange={setPageSize}
        onPreviewPhoto={setPreviewPhotoUrl} lang={lang}
        favorites={favorites} onToggleFavorite={toggleFavorite}
        onStudentUpdated={updated=>setStudents(list=>list.map(s=>s.id===updated.id?updated:s))}/>
      </ErrorBoundary>

      {filterLevel&&filterGroup&&<AssignedServants servants={assignedServants} loading={servantsLoading} show={showAssignedServants} onToggle={()=>setShowAssignedServants(v=>!v)} lang={lang}/>}

      {showForm&&<StudentFormModal student={selectedStudent} activeLevels={activeLevels} churches={churches} gradeOptions={gradeOptions}
        onClose={()=>setShowForm(false)}
        onSuccess={(page:number)=>{fetchStudents(page);fetchStats()}} currentPage={pagination.page}
        onOptimisticAdd={s=>startTransition(()=>addOptimisticStudent({type:'add',student:s}))} lang={lang} defaultChurch={defaultChurch} schoolChurch={schoolChurch}/>}

      {showDetail&&selectedStudent&&<StudentDetailModal key={selectedStudent.id} student={selectedStudent}
        position={detailNav?{index:detailNav.index,total:detailNav.total}:undefined}
        onPrev={detailNav?.canPrev?()=>goAdjacent(-1):undefined}
        onNext={detailNav?.canNext?()=>goAdjacent(1):undefined}
        navBusy={navBusy}
        onClose={()=>setShowDetail(false)} onEdit={()=>{setShowDetail(false);openEdit(selectedStudent)}} onPreviewPhoto={setPreviewPhotoUrl} lang={lang}/>}

      {showDelete&&selectedStudent&&<StudentDeleteModal student={selectedStudent} onClose={()=>setShowDelete(false)} onConfirm={handleDelete} lang={lang}/>}

      {showImport&&<StudentImportModal onClose={()=>setShowImport(false)} onSuccess={()=>{fetchStudents(1);fetchStats()}} levelNameMap={levelNameMap} lang={lang}/>}

      {showAssignServant&&<StudentAssignServantModal studentIds={[...selectedIds]} onClose={()=>setShowAssignServant(false)} onSuccess={()=>{setSelectedIds(new Set());fetchStudents(pagination.page)}} lang={lang}/>}

      {showDuplicates&&<StudentDuplicatesModal onClose={()=>setShowDuplicates(false)} onChanged={()=>{fetchStudents(pagination.page);fetchStats()}} lang={lang}/>}

      <StudentBulkModals
        showBulkDelete={bulkOpen.delete} showBulkStatus={bulkOpen.status} showBulkLevel={bulkOpen.level} showBulkGrade={bulkOpen.grade}
        onClose={modal=>setBulkOpen(b=>({...b,[modal]:false}))}
        selectedIds={selectedIds} activeLevels={activeLevels} gradeOptions={gradeOptions}
        onSuccess={page=>{setSelectedIds(new Set());fetchStudents(page);fetchStats()}} currentPage={pagination.page}
        toast={toast} lang={lang}/>

      {previewPhotoUrl&&(
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-black/70 p-4" onClick={()=>setPreviewPhotoUrl('')} onKeyDown={e=>{if(e.key==='Escape')setPreviewPhotoUrl('')}} role="presentation">
          <div role="dialog" aria-modal="true" aria-label={t('Student Photo','صورة الطالب')} className="relative max-w-lg max-h-[80vh] outline-hidden" onClick={e=>e.stopPropagation()} tabIndex={-1} autoFocus>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewPhotoUrl} alt={selectedStudent ? `${selectedStudent.firstName} ${selectedStudent.lastName}` : 'Student photo'} className="max-w-full max-h-[75vh] rounded-2xl shadow-2xl object-contain"/>
            <Button variant="ghost" size="icon" onClick={()=>setPreviewPhotoUrl('')} className="absolute -top-3 -inset-e-3 rounded-full bg-white p-1.5 shadow-lg hover:bg-gray-100" aria-label={t('Close photo','إغلق الصورة')}><X className="h-4 w-4 text-gray-600"/></Button>
          </div>
        </div>
      )}
    </div>
  )
}
