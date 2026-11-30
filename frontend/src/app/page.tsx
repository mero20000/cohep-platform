'use client'

import { useState, useEffect, useRef } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { motion, AnimatePresence, useReducedMotion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { HeroCross3D } from '@/components/hero-cross-3d'
import { HeroAlpha } from '@/components/hero-alpha-omega'
import {
  ArrowRight, BookOpen, BarChart3, Trophy,
  Users, Calendar, GraduationCap, Globe, Music,
  CheckCircle2, Star, ChevronRight, Cross, CalendarPlus,
  ClipboardCheck, Target, Award, Sparkles, Heart, Shield, Code2, SlidersHorizontal, Zap,
  Quote, Church, BookMarked, PlayCircle, Music2, Music3, FileMusic, Crown,
  Bell, Megaphone, UserCheck, Download, Layers, FileDown, GitBranch, Lock, Wifi, Search as SearchIcon
} from 'lucide-react'

// ─── CONTENT ────────────────────────────────────────────────────────────────

const content = {
  en: {
    meta: {
      title: 'COHEP | Coptic Orthodox Hymn Education Platform',
      description: 'Free, open-source platform to teach Coptic hymns, track student progress, engage parents, and preserve 1,700 years of Coptic Orthodox heritage.',
    },
    nav: {
      whyMatters: 'Why It Matters',
      curriculum: 'Curriculum',
      openSource: 'Open Source',
      community: 'Features',
      signIn: 'Church sign in',
      getStarted: 'Register Your Church',
    },
    hero: {
      eyebrow: 'Free · Open-Source · Built for the Church',
      headline: 'Every child carries\n1,700 years forward.',
      quote: '"Children must feel the Church considers them members, not merely their parents\' companions."',
      quoteAttrib: '- H.G. Bishop Samuel',
      sub: 'Register your church to teach authentic Coptic hymns, track real progress, engage families, and form the next generation in living tradition.',
      cta1: 'Register Your Church',
      cta2: 'Try Demo',
      cta3: 'Explore Platform',
    },
    stats: {
      items: [
        { value: '255+', label: 'Hymns', context: 'Doxology, Tasbeha, Tafshelet, Liturgical responses — with Cantor sources and audio guides', emoji: '🎵' },
        { value: '10', label: 'Curriculum Levels', context: 'Alphabet to Leadership Training — fully configurable by your church', emoji: '📚' },
        { value: '1,700', label: 'Years of Tradition', context: 'Unbroken heritage, now digitally preserved', emoji: '⛪' },
        { value: '100%', label: 'Free Forever', context: 'No paywalls, no hidden costs, no compromise', emoji: '🎁' },
      ],
    },
    why: {
      headline: 'Why COHEP exists.',
      beats: [
        {
          num: '01',
          headline: 'Faithful servants. Fragile systems.',
          body: 'Every week, servants across the Coptic world teach hymns from memory, track students on paper, and rely on WhatsApp groups to keep parents informed. They are faithful. But the system was never built to support them.\n\nWhen a servant burns out, the knowledge goes with them. When a child falls behind, no one knows. When a parent cannot see what their child is learning, belonging is quietly lost.\n\nThis is not a failure of faith. It is a failure of infrastructure.',
        },
        {
          num: '02',
          headline: 'The Church is the teacher. The servant is the hero.',
          body: 'COHEP is not software. It is a ministry. A free, open-source platform built by the Coptic Orthodox community to give every servant the tools they need: without cost, without complexity, without compromise.\n\nCOHEP simply holds the records, tracks the progress, and keeps the threads from fraying.',
        },
        {
          num: '03',
          headline: 'One global community of churches, one living tradition.',
          body: 'Imagine thousands of Coptic churches around the world (from Cairo to Sydney, from Los Angeles to London) sharing a single curriculum, collaborating on hymn recordings, and tracking the spiritual growth of an entire generation. Not as a corporation. As a Church.\n\nThat is what COHEP is building toward.',
        },
      ],
      cta: 'Explore the Platform',
    },
    audience: {
      eyebrow: 'Who COHEP Serves',
      headline: 'One platform. Every calling.',
      cards: [
        {
          icon: Church,
          title: 'Bishops & Priests',
          sub: 'For those who lead',
          desc: 'Oversee hymn education across your entire diocese. Approve curricula, monitor progress, and ensure every church under your care is building on the same authentic foundation.',
          features: ['Diocese-wide oversight', 'Curriculum approval', 'Multi-church analytics', 'Servant management'],
        },
        {
          icon: Users,
          title: 'Servants & Hymn Teachers',
          sub: 'For those who teach',
          desc: 'Plan every lesson, mark attendance, assess students, and track progress, all in one place. Spend your energy on teaching, not on paperwork.',
          features: ['Lesson planning', 'Attendance tracking', 'Oral & written assessments', 'Progress dashboards'],
        },
        {
          icon: Heart,
          title: 'Parents',
          sub: 'For those who raise',
          desc: 'Watch your child\'s spiritual journey unfold. See their attendance, progress, earned badges, and certificates through a dedicated parent portal.',
          features: ['Real-time progress', 'Attendance alerts', 'Badges & certificates', 'Church announcements'],
        },
        {
          icon: Star,
          title: 'Students',
          sub: 'For those who learn',
          desc: 'Learn hymns, earn XP, watch your own growth unfold, and discover your place in the Body of Christ. Every lesson is a step toward belonging.',
          features: ['Personal growth journey', 'XP & badges', 'Hymn library access', 'Coptic language study'],
        },
      ],
    },
    curriculum: {
      eyebrow: 'Educational Journey',
      headline: '10 levels. A lifetime of worship.',
      sub: 'From the Coptic alphabet to leading Tasbeha: a complete, structured journey from beginner to certified hymn teacher.',
      levels: [
        { range: '1-3', title: 'Foundation', desc: 'Basic hymns, Coptic alphabet, and liturgical introduction', icon: Music2 },
        { range: '4-6', title: 'Intermediate', desc: 'Complex melodies, rites study, and Coptic grammar', icon: Music3 },
        { range: '7-8', title: 'Advanced', desc: 'Liturgical analysis, advanced hymns, and theology', icon: FileMusic },
        { range: '9-10', title: 'Mastery', desc: 'Leadership training, teaching methods, and certification', icon: Crown },
      ],
    },
    pillars: {
      eyebrow: 'What Every Child Deserves to Know',
      headline: 'Three pillars of Coptic heritage.',
      sub: 'A complete curriculum covering hymns, rites, and language: the living foundation of 1,700 years of unbroken tradition.',
      items: [
        {
          icon: Music,
          title: 'Coptic Hymns',
          desc: '255+ hymns (Doxology, Tasbeha, Tafshelet, and Liturgical responses) with Coptic script, transliteration, and audio guides sourced from trusted Cantors. Example: Ⲭⲏⲣⲉ ⲛⲉ Ⲙ̀ⲁⲣⲓⲁ (Khere ne Maria)',
          list: ['Doxology', 'Tasbeha', 'Tafshelet', 'Liturgical responses'],
        },
        {
          icon: Cross,
          title: 'Church Rites',
          desc: 'Understand the structure and theology of Coptic liturgical rites and sacraments through structured, progressive study.',
          list: ['Holy Liturgy', 'Baptism rite', 'Wedding rite', 'Funeral rite'],
        },
        {
          icon: BookOpen,
          title: 'Coptic Language',
          desc: 'From the alphabet to grammar to fluency: master the language that connects every believer to the original voice of the Church.',
          list: ['Coptic alphabet', 'Grammar rules', 'Vocabulary', 'Reading practice'],
        },
      ],
    },
    formation: {
      eyebrow: 'Formation, Not Just Education',
      headline: 'A child who sings "Khere Ne Maria" today will teach it to the next generation.',
      copticExample: 'Ⲭⲏⲣⲉ ⲛⲉ Ⲙ̀ⲁⲣⲓⲁ',
      body: 'COHEP tracks more than grades. It tracks growth in knowledge, participation, and love for the Church. Every lesson is one more thread in the tapestry of a life formed by worship.\n\nEvery child in your church deserves to know these hymns. Not because they have to. Because they belong.',
    },
    howItWorks: {
      eyebrow: 'How It Works',
      headline: 'From registration to teaching in minutes.',
      steps: [
        { num: '01', icon: Church, title: 'Register your church', desc: 'Create your church profile and set up your academic year. Takes about 5 minutes.' },
        { num: '02', icon: BookMarked, title: 'Customize your curriculum', desc: 'Choose hymns, set levels, and assign lessons. The platform handles the scheduling.' },
        { num: '03', icon: Users, title: 'Invite your servants', desc: 'Add servants, assign them to groups, and give them the tools to teach.' },
        { num: '04', icon: Award, title: 'Teach and track growth', desc: 'Mark attendance, assess students, and watch them earn XP, badges, and certificates.' },
      ],
    },
    openSource: {
      eyebrow: 'Free. Open. Ours. Forever.',
      headline: 'Built by the community, owned by the Church.',
      sub: 'COHEP is open-source. Every line of code belongs to the Church. No investors, no paywalls, no vendor lock-in, ever.',
      items: [
        { icon: Heart, title: 'Free forever', desc: 'No paywalls, no hidden costs, no credit card. Always free for every church, everywhere.' },
        { icon: Code2, title: 'Fully open-source', desc: 'Browse, audit, and contribute on GitHub. Transparency is built into every feature.' },
        { icon: Shield, title: 'Your data stays yours', desc: 'Self-host or use our cloud. Your data belongs to your church, not to us.' },
        { icon: SlidersHorizontal, title: 'Fully customizable', desc: 'Adapt curricula, hymns, roles, and pacing to your church\'s specific tradition.' },
        { icon: Globe, title: 'Community-governed', desc: 'Built by Coptic developers, servants, and clergy worldwide. The community decides the roadmap.' },
        { icon: GitBranch, title: 'Contribute freely', desc: 'Code, translations, hymn data, curriculum design: all contributions are welcome on GitHub.' },
      ],
      cta: 'View on GitHub',
    },
    features: {
      eyebrow: 'Platform Capabilities',
      headline: 'Everything a church needs to teach hymns well.',
      groups: [
        {
          title: 'Teaching & Curriculum',
          icon: BookOpen,
          items: ['Structured curriculum management', 'Academic calendar', 'Weekly lesson planning', 'Hymn library (255+ hymns)', 'Coptic language lessons', 'Church rites & rituals', 'Audio recordings & videos', 'PowerPoint lessons', 'PDF resources'],
        },
        {
          title: 'Student & Parent',
          icon: Users,
          items: ['Student management', 'Parent portal', 'Attendance tracking', 'Gamification (XP, badges, certificates)', 'Progress tracking', 'Oral & written exams', 'Practical hymn recitation', 'Audio/video submissions', 'Notifications & announcements'],
        },
        {
          title: 'Administration',
          icon: BarChart3,
          items: ['Church hierarchy', 'Multi-role security', 'Curriculum allocation', 'Analytics & dashboards', 'Reporting', 'PDF/Excel exports', 'Church events & feast management', 'Pending registration approval', 'Multi-church oversight'],
        },
      ],
    },
    faq: [
      { q: 'Is COHEP really free?', a: 'Yes. COHEP is completely free and open-source. No paywalls, no premium tiers, no hidden fees. It is a ministry, not a business.' },
      { q: 'Do I need technical skills to set it up?', a: 'Not at all. COHEP is designed for servants and clergy of any technical background. If you can use a web browser, you can use COHEP. Setup takes about 5 minutes.' },
      { q: 'Is my church\'s data secure?', a: 'Yes. COHEP is open-source so security can be audited by anyone. Your data is encrypted and belongs entirely to your church. Self-hosting is always an option.' },
      { q: 'Can I customize the curriculum for my tradition?', a: 'Absolutely. Every church can customize levels, hymns, and pacing. You follow your tradition while benefiting from a shared global structure.' },
      { q: 'Who maintains COHEP?', a: 'COHEP is maintained by a community of Coptic Orthodox developers, servants, and clergy. The roadmap is community-driven and transparent.' },
      { q: 'Can our diocese manage multiple churches?', a: 'Yes. COHEP has full multi-church support with diocese-level oversight, allowing bishops and administrators to manage multiple churches from one account.' },
      { q: 'What languages are supported?', a: 'English and Arabic are supported today. The architecture supports adding more languages, and we welcome translation contributions from the community.' },
      { q: 'Does it work on phones and tablets?', a: 'Yes. COHEP works on any device: phone, tablet, or computer. The interface is fully responsive and designed to be used in the classroom.' },
    ],
    cta: {
      headline: 'The Church\'s heritage.\nYour children\'s future.',
      sub: 'Join hundreds of servants already using COHEP to preserve Coptic heritage and form the next generation of faithful worshippers.',
      btn1: 'Register Your Church',
      btn2: 'Explore the Platform',
      btn3: 'View on GitHub',
      trust: 'Free forever · No credit card · Open-source',
    },
    footer: {
      tagline: 'Free, open-source Coptic Orthodox hymn education.',
      copyright: '© 2026 Coptic Orthodox Hymn Education Platform (COHEP). All rights reserved.',
      newsletter: 'Stay updated',
      newsletterDesc: 'Platform news, new hymns, and community updates.',
      emailPlaceholder: 'your@email.com',
      emailLabel: 'Email address',
      subscribeBtn: 'Subscribe',
      linksLabel: 'Links',
      subscribeSuccess: 'Thanks for subscribing!',
      subscribeError: 'Something went wrong. Try again.',
      links: [
        { label: 'Why It Matters', href: '#why' },
        { label: 'Curriculum', href: '#curriculum' },
        { label: 'Open Source', href: '#open-source' },
        { label: 'Privacy', href: '/privacy' },
        { label: 'Terms', href: '/terms' },
        { label: 'Sign In', href: '/auth/login' },
      ],
    },
  },
  ar: {
    meta: {
      title: 'كوهيب | منصة تعليم التراتيب القبطية الأرثوذكسية',
      description: 'منصة مجانية مفتوحة المصدر لتعليم التراتيب القبطية، تتبع تقدم الطلاب، وإشراك الأهالي، والحفاظ على 1700 عام من التراث القبطي الأرثوذكسي.',
    },
    nav: {
      whyMatters: 'لماذا هذا مهم',
      curriculum: 'المنهج',
      openSource: 'مصدر مفتوح',
      community: 'المزايا',
      signIn: 'دخول الكنيسة',
      getStarted: 'سجّل كنيستك',
    },
    hero: {
      eyebrow: 'مجاني · مصدر مفتوح · بُني للكنيسة',
      headline: 'كل طفل يحمل\n1700 عام للأمام.',
      quote: '"الأطفال في حاجة إلى الشعور بأن الكنيسة تعتبرهم أعضاء فيها، وليس مجرد مرافقين لوالديهم."',
      quoteAttrib: '- نيافة الأنبا صموئيل',
      sub: 'سجّل كنيستك لتعليم التراتيب الأصيلة وتتبع التقدم الحقيقي وإشراك الأهالي وتكوين الجيل القادم في التراث الحي.',
      cta1: 'سجّل كنيستك',
      cta2: 'جرّب بدون تسجيل',
      cta3: 'استكشف المنصة',
    },
    stats: {
      items: [
        { value: '+255', label: 'ترنيمة', context: 'دوكسولوجيا وتسبحة وتفشيلة وردود ليتورجية — مع مصادر القنديل والأدلة الصوتية', emoji: '🎵' },
        { value: '10', label: 'مستويات تعليمية', context: 'من الأبجدية إلى تدريب القيادة — قابلة للتخصيص بالكامل من قبل كنيستك', emoji: '📚' },
        { value: '1,700', label: 'سنة من التراث', context: 'تراث متواصل محفوظ رقمياً', emoji: '⛪' },
        { value: '100%', label: 'مجاني للأبد', context: 'بدون جدران دفع أو رسوم خفية', emoji: '🎁' },
      ],
    },
    why: {
      headline: 'لماذا وُجدت كوهيب.',
      beats: [
        {
          num: '01',
          headline: 'خدام أوفياء. أنظمة هشة.',
          body: 'في كل أسبوع، يُعلّم الخدام التراتيب من حفظهم، ويتابعون الطلاب على الورق، ويعتمدون على مجموعات واتساب للتواصل مع الأهالي. هم أوفياء. لكن النظام لم يُبنَ ليدعمهم.\n\nحين يحترق خادم، تذهب معه المعرفة. حين يتأخر طفل، لا أحد يعلم. حين لا يرى الأب ما يتعلمه طفله، يُفقد الانتماء بصمت.\n\nهذا ليس إخفاقاً في الإيمان. إنه إخفاق في البنية التحتية.',
        },
        {
          num: '02',
          headline: 'الكنيسة هي المعلم. الخادم هو البطل.',
          body: 'كوهيب ليست برنامجاً. إنها خدمة. منصة مجانية مفتوحة المصدر بناها مجتمع الكنيسة القبطية الأرثوذكسية لمنح كل خادم الأدوات التي يحتاجها: بدون تكلفة، بدون تعقيد، بدون تنازل.\n\nكوهيب تحتفظ بالسجلات وتتابع التقدم وتمنع الخيوط من الانقطاع.',
        },
        {
          num: '03',
          headline: 'مجتمع كنائس عالمي واحد، وتراث حي واحد.',
          body: 'تخيّل آلاف الكنائس القبطية حول العالم (من القاهرة إلى سيدني، من لوس أنجلوس إلى لندن) تتشارك منهجاً واحداً، وتتعاون على تسجيلات التراتيب، وتتابع النمو الروحي لجيل كامل. لا كشركة. بل ككنيسة.\n\nهذا ما تسعى كوهيب إلى بنائه.',
        },
      ],
      cta: 'استكشف المنصة',
    },
    audience: {
      eyebrow: 'من تخدم كوهيب',
      headline: 'منصة واحدة. كل دعوة.',
      cards: [
        {
          icon: Church,
          title: 'الأساقفة والكهنة',
          sub: 'لمن يقودون',
          desc: 'أشرف على تعليم التراتيب في أبرشيتك بأكملها. اعتمد المناهج، وتابع التقدم، وتأكد من أن كل كنيسة تبني على الأساس الأصيل ذاته.',
          features: ['إشراف على مستوى الأبرشية', 'اعتماد المناهج', 'تحليلات متعددة الكنائس', 'إدارة الخدام'],
        },
        {
          icon: Users,
          title: 'الخدام ومعلمو التراتيب',
          sub: 'لمن يُعلّمون',
          desc: 'خطط لكل درس، وسجّل الحضور، وقيّم الطلاب، وتابع التقدم، كل ذلك في مكان واحد. أمضِ طاقتك في التعليم، لا في الأوراق.',
          features: ['تخطيط الدروس', 'تتبع الحضور', 'التقييم الشفهي والكتابي', 'لوحات التقدم'],
        },
        {
          icon: Heart,
          title: 'أولياء الأمور',
          sub: 'لمن يُربّون',
          desc: 'شاهد رحلة طفلك الروحية تتكشّف. اطّلع على حضوره وتقدمه والشارات والشهادات التي حصل عليها من بوابة مخصصة لك.',
          features: ['التقدم الفوري', 'تنبيهات الحضور', 'الشارات والشهادات', 'إعلانات الكنيسة'],
        },
        {
          icon: Star,
          title: 'الطلاب',
          sub: 'لمن يتعلمون',
          desc: 'تعلّم التراتيب، واكسب نقاط XP، وشاهد تقدمك الشخصي يتكشّف، واكتشف مكانك في جسد المسيح. كل درس خطوة نحو الانتماء.',
          features: ['التعلم التفاعلي', 'نقاط XP والشارات', 'مكتبة التراتيب', 'دراسة اللغة القبطية'],
        },
      ],
    },
    curriculum: {
      eyebrow: 'الرحلة التعليمية',
      headline: '10 مستويات. عبادة مدى الحياة.',
      sub: 'من الأبجدية القبطية إلى قيادة التسبحة: رحلة كاملة ومنظّمة من المبتدئ إلى معلم التراتيب المعتمد.',
      levels: [
        { range: '1-3', title: 'الأساسيات', desc: 'التراتيب الأساسية والأبجدية القبطية والمقدمة الليتورجية', icon: Music2 },
        { range: '4-6', title: 'المتوسط', desc: 'الألحان المعقدة ودراسة الطقوس والقواعد القبطية', icon: Music3 },
        { range: '7-8', title: 'المتقدم', desc: 'التحليل الليتورجي والتراتيب المتقدمة واللاهوت', icon: FileMusic },
        { range: '9-10', title: 'الإتقان', desc: 'تدريب القيادة وأساليب التدريس والاعتماد', icon: Crown },
      ],
    },
    pillars: {
      eyebrow: 'ما يستحقه كل طفل أن يعرفه',
      headline: 'ثلاث ركائز للتراث القبطي.',
      sub: 'منهج شامل يغطي التراتيب والطقوس واللغة: الأساس الحي لـ 1700 عام من التقليد المتواصل.',
      items: [
        {
          icon: Music,
          title: 'التراتيب القبطية',
          desc: '+255 ترنيمة (الدوكسولوجيا والتسبحة والتفشيلة والردود الليتورجية) مع النص القبطي والتحويل الصوتي والأدلة الصوتية من القناديل الموثوقين. مثال: Ⲭⲏⲣⲉ ⲛⲉ Ⲙ̀ⲁⲣⲓⲁ (خيري ني ماريا)',
          list: ['الدوكسولوجيا', 'التسبحة', 'التفشيلة', 'الردود الليتورجية'],
        },
        {
          icon: Cross,
          title: 'الطقوس الكنسية',
          desc: 'افهم بنية ولاهوت الطقوس والأسرار القبطية من خلال دراسة منظّمة ومتدرجة.',
          list: ['القداس الإلهي', 'طقس المعمودية', 'طقس الزواج', 'طقس الجنازة'],
        },
        {
          icon: BookOpen,
          title: 'اللغة القبطية',
          desc: 'من الأبجدية إلى القواعد إلى الطلاقة: أتقن اللغة التي تربط كل مؤمن بالصوت الأصيل للكنيسة.',
          list: ['الأبجدية القبطية', 'القواعد النحوية', 'المفردات', 'ممارسة القراءة'],
        },
      ],
    },
    formation: {
      eyebrow: 'تكوين، لا مجرد تعليم',
      headline: 'طفل يتعلم "شيري ني ماريا" اليوم سيعلمها للجيل القادم.',
      copticExample: 'Ⲭⲏⲣⲉ ⲛⲉ Ⲙ̀ⲁⲣⲓⲁ',
      body: 'كوهيب لا تتتبع الدرجات فقط. إنها تتتبع النمو في المعرفة والمشاركة وحب الكنيسة. كل درس خيط آخر في نسيج حياة مُشكَّلة بالعبادة.\n\nكل طفل في كنيستك يستحق أن يعرف هذه التراتيب. ليس لأنه مُلزَم. بل لأنه ينتمي.',
    },
    howItWorks: {
      eyebrow: 'كيف يعمل',
      headline: 'من التسجيل إلى التعليم في دقائق.',
      steps: [
        { num: '01', icon: Church, title: 'سجّل كنيستك', desc: 'أنشئ ملف كنيستك وحدّد عامك الدراسي. يستغرق حوالي 5 دقائق.' },
        { num: '02', icon: BookMarked, title: 'خصص منهجك', desc: 'اختر التراتيب وحدّد المستويات وعيّن الدروس. المنصة تتولى الجدولة.' },
        { num: '03', icon: Users, title: 'ادعُ خدامك', desc: 'أضف الخدام وعيّنهم للمجموعات وامنحهم أدوات التعليم.' },
        { num: '04', icon: Award, title: 'علّم وتابع النمو', desc: 'سجّل الحضور وقيّم الطلاب وشاهدهم يكسبون نقاط XP والشارات والشهادات.' },
      ],
    },
    openSource: {
      eyebrow: 'مجاني. مفتوح. ملكنا. للأبد.',
      headline: 'بُني بواسطة المجتمع، يملكه الكنيسة.',
      sub: 'كوهيب مصدر مفتوح. كل سطر برمجي مملوك للكنيسة. لا مستثمرين، لا جدران دفع، لا احتكار، أبداً.',
      items: [
        { icon: Heart, title: 'مجاني للأبد', desc: 'لا جدران دفع ولا تكاليف خفية ولا بطاقة ائتمان. مجاني دائماً لكل كنيسة في كل مكان.' },
        { icon: Code2, title: 'مصدر مفتوح بالكامل', desc: 'تصفح وراجع وساهم على GitHub. الشفافية مبنية في كل ميزة.' },
        { icon: Shield, title: 'بياناتك تبقى لك', desc: 'استضف بنفسك أو استخدم سحابتنا. بياناتك مملوكة لكنيستك، ليس لنا.' },
        { icon: SlidersHorizontal, title: 'قابل للتخصيص بالكامل', desc: 'كيّف المناهج والتراتيب والأدوار والوتيرة حسب تقاليد كنيستك.' },
        { icon: Globe, title: 'إدارة المجتمع', desc: 'بُني بواسطة مطورين وخدام وإكليروس أقباط حول العالم. المجتمع يقرر خارطة الطريق.' },
        { icon: GitBranch, title: 'ساهم بحرية', desc: 'الكود والترجمات وبيانات التراتيب وتصميم المناهج: كل المساهمات مرحب بها على GitHub.' },
      ],
      cta: 'اعرض على GitHub',
    },
    features: {
      eyebrow: 'إمكانيات المنصة',
      headline: 'كل ما تحتاجه الكنيسة لتعليم التراتيب بشكل جيد.',
      groups: [
        {
          title: 'التعليم والمنهج',
          icon: BookOpen,
          items: ['إدارة المنهج المنظّم', 'التقويم الأكاديمي', 'تخطيط الدروس الأسبوعية', 'مكتبة التراتيب (+255 ترنيمة)', 'دروس اللغة القبطية', 'الطقوس والشعائر الكنسية', 'التسجيلات الصوتية والمرئية', 'دروس PowerPoint', 'موارد PDF'],
        },
        {
          title: 'الطلاب وأولياء الأمور',
          icon: Users,
          items: ['إدارة الطلاب', 'بوابة أولياء الأمور', 'تتبع الحضور', 'التلعيب (نقاط XP، شارات، شهادات)', 'تتبع التقدم', 'الامتحانات الشفهية والكتابية', 'الترتيل التطبيقي', 'تقديم التسجيلات الصوتية والمرئية', 'الإشعارات والإعلانات'],
        },
        {
          title: 'الإدارة',
          icon: BarChart3,
          items: ['التسلسل الهرمي الكنسي', 'أمان متعدد الأدوار', 'توزيع المنهج', 'التحليلات ولوحات التحكم', 'التقارير', 'تصدير PDF/Excel', 'إدارة الفعاليات والأعياد', 'اعتماد طلبات التسجيل', 'إشراف على كنائس متعددة'],
        },
      ],
    },
    faq: [
      { q: 'هل كوهيب مجانية حقاً؟', a: 'نعم. كوهيب مجانية تماماً ومفتوحة المصدر. لا جدران دفع ولا مستويات مميزة ولا رسوم خفية. هي خدمة وليست شركة.' },
      { q: 'هل أحتاج مهارات تقنية للإعداد؟', a: 'لا على الإطلاق. كوهيب مصممة للخدام والإكليروس من أي خلفية تقنية. إذا كنت تستخدم متصفح الويب، يمكنك استخدام كوهيب. الإعداد يستغرق 5 دقائق.' },
      { q: 'هل بيانات كنيستي آمنة؟', a: 'نعم. كوهيب مفتوحة المصدر بحيث يمكن لأي شخص تدقيق الأمان. بياناتك مشفرة ومملوكة بالكامل لكنيستك. الاستضافة الذاتية متاحة دائماً.' },
      { q: 'هل يمكنني تخصيص المنهج لتقاليد كنيستي؟', a: 'بالتأكيد. كل كنيسة يمكنها تخصيص المستويات والتراتيب والوتيرة. تتبع تقاليدك بينما تستفيد من هيكل عالمي مشترك.' },
      { q: 'من يصون كوهيب؟', a: 'كوهيب تتم صيانتها بواسطة مجتمع من المطورين والخدام والإكليروس الأقباط. خارطة الطريق يقودها المجتمع وبشفافية.' },
      { q: 'هل يمكن لأبرشيتنا إدارة كنائس متعددة؟', a: 'نعم. كوهيب تدعم الإشراف على مستوى الأبرشية بالكامل، مما يتيح للأساقفة والمديرين إدارة كنائس متعددة من حساب واحد.' },
      { q: 'ما اللغات المدعومة؟', a: 'اللغتان الإنجليزية والعربية مدعومتان حالياً. البنية تدعم إضافة المزيد من اللغات، ونرحب بمساهمات الترجمة من المجتمع.' },
      { q: 'هل تعمل على الهواتف والأجهزة اللوحية؟', a: 'نعم. كوهيب تعمل على أي جهاز: هاتف أو حاسوب لوحي أو كمبيوتر. الواجهة متجاوبة بالكامل ومصممة للاستخدام في الفصل الدراسي.' },
    ],
    cta: {
      headline: 'تراث الكنيسة.\nمستقبل أطفالك.',
      sub: 'انضم إلى مئات الخدام الذين يستخدمون كوهيب بالفعل للحفاظ على التراث القبطي وتكوين الجيل القادم من المؤمنين.',
      btn1: 'سجّل كنيستك',
      btn2: 'استكشف المنصة',
      btn3: 'اعرض على GitHub',
      trust: 'مجاني للأبد · بدون بطاقة ائتمان · مصدر مفتوح',
    },
    footer: {
      tagline: 'تعليم التراتيب القبطية مجاناً ومفتوح المصدر.',
      copyright: '© 2026 منصة تعليم التراتيب القبطية الأرثوذكسية (كوهيب). جميع الحقوق محفوظة.',
      newsletter: 'ابق على اطلاع',
      newsletterDesc: 'أخبار المنصة وتراتيب جديدة وتحديثات المجتمع.',
      emailPlaceholder: 'بريدك@الإلكتروني.com',
      emailLabel: 'البريد الإلكتروني',
      subscribeBtn: 'اشتراك',
      linksLabel: 'روابط',
      subscribeSuccess: 'شكراً لاشتراكك!',
      subscribeError: 'حدث خطأ. حاول مجدداً.',
      links: [
        { label: 'لماذا هذا مهم', href: '#why' },
        { label: 'المنهج', href: '#curriculum' },
        { label: 'مصدر مفتوح', href: '#open-source' },
        { label: 'الخصوصية', href: '/privacy' },
        { label: 'الشروط', href: '/terms' },
        { label: 'تسجيل الدخول', href: '/auth/login' },
      ],
    },
  },
}

// ─── SHARED UI COMPONENTS ───────────────────────────────────────────────────

type RevealVariant = 'up' | 'left' | 'right' | 'scale'

// SSR / no-JS safe reveal: content is visible by default; the `.js` class
// (added in layout.tsx) + CSS hide it only when we can animate it in.
function FadeIn({ children, delay = 0, className = '', variant = 'up' }: { children: React.ReactNode; delay?: number; className?: string; variant?: RevealVariant }) {
  return (
    <div
      className={cn('reveal', className)}
      data-variant={variant}
      style={delay ? { transitionDelay: `${delay}s` } : undefined}
    >
      {children}
    </div>
  )
}

function useRevealOnScroll() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll<HTMLElement>('.reveal:not(.reveal-visible)'))
    if (els.length === 0) return
    if (typeof IntersectionObserver === 'undefined') {
      els.forEach(el => el.classList.add('reveal-visible'))
      return
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('reveal-visible')
          io.unobserve(entry.target)
        }
      })
    }, { rootMargin: '0px 0px -60px 0px', threshold: 0.08 })
    els.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [])
}

const focusRingDark = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950'
const ctaPrimaryClass = `flex items-center justify-center gap-2 px-8 py-3.5 bg-linear-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-gray-950 font-semibold rounded-xl shadow-xl shadow-gold-500/25 transition-all text-sm ${focusRingDark}`
const ctaSecondaryClass = `px-8 py-3.5 border border-gray-700 text-gray-300 hover:bg-gray-800 hover:text-white font-medium rounded-xl transition-all text-sm ${focusRingDark}`

function Eyebrow({ children, light = false }: { children: React.ReactNode; light?: boolean }) {
  return (
    <p className={`text-xs font-bold tracking-[0.15em] uppercase ${light ? 'text-gold-400' : 'text-gold-700'}`}>
      {children}
    </p>
  )
}

function CrossPatternBg({ className = '' }: { className?: string }) {
  return (
    <div className={`absolute inset-0 opacity-[0.03] pointer-events-none ${className}`} aria-hidden="true">
      <svg className="w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <pattern id="crossP" x="0" y="0" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M10 2L10 18M2 10L18 10" stroke="currentColor" strokeWidth="0.5" fill="none" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill="url(#crossP)" />
      </svg>
    </div>
  )
}

function GradientOrbs() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      <div className="absolute -top-40 -left-40 w-[600px] h-[600px] bg-gold-500/8 rounded-full blur-3xl" />
      <div className="absolute -bottom-40 -right-40 w-[500px] h-[500px] bg-amber-400/8 rounded-full blur-3xl" />
    </div>
  )
}

// Platform preview carousel
function PreviewCarousel({ isAr }: { isAr: boolean }) {
  const [activeTab, setActiveTab] = useState(0)
  const prevTabRef = useRef(0)
  const reduce = useReducedMotion()

  const tabs = [
    { label: isAr ? 'لوحة التحكم' : 'Dashboard', content: <DashboardPreview isAr={isAr} /> },
    { label: isAr ? 'الطلاب' : 'Students', content: <StudentsPreview isAr={isAr} /> },
    { label: isAr ? 'الحضور' : 'Attendance', content: <AttendancePreview isAr={isAr} /> },
    { label: isAr ? 'التلعيب' : 'Gamification', content: <GamificationPreview isAr={isAr} /> },
  ]

  return (
    <FadeIn>
      <div className="relative mx-auto max-w-[900px]">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
          className="rounded-[14px] bg-linear-to-br from-gray-800 to-gray-900 p-2 sm:p-3 shadow-2xl shadow-gray-900/50 border border-gray-700/50"
        >
          <div className="flex items-center justify-center mb-2 sm:mb-3 relative">
            <div className="hidden sm:flex absolute start-3 items-center gap-1.5">
              <motion.div
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 2, repeat: Infinity }}
                className="h-2.5 w-2.5 rounded-full bg-red-400/70"
              />
              <motion.div
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 2, repeat: Infinity, delay: 0.2 }}
                className="h-2.5 w-2.5 rounded-full bg-amber-400/70"
              />
              <motion.div
                animate={{ opacity: [0.5, 1, 0.5] }}
                transition={{ duration: 2, repeat: Infinity, delay: 0.4 }}
                className="h-2.5 w-2.5 rounded-full bg-green-400/70"
              />
            </div>
            <motion.div
              animate={{ opacity: [0.8, 1, 0.8] }}
              transition={{ duration: 1.5, repeat: Infinity }}
              className="flex items-center gap-2 rounded-full bg-gray-700/80 backdrop-blur-xs px-4 py-1 border border-gray-600/30"
            >
              <motion.div
                animate={{ scale: [1, 1.2, 1] }}
                transition={{ duration: 1, repeat: Infinity }}
                className="h-1.5 w-1.5 rounded-full bg-green-400"
              />
              <span className="text-[10px] text-gray-400 font-medium">cohep.church</span>
            </motion.div>
          </div>
          <div className="relative aspect-4/5 sm:aspect-16/10 overflow-hidden rounded-lg bg-white shadow-inner">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, x: activeTab > prevTabRef.current ? 32 : -32, y: 8 }}
                animate={{ opacity: 1, x: 0, y: 0 }}
                exit={{ opacity: 0, x: activeTab > prevTabRef.current ? -32 : 32, y: -8 }}
                transition={{ duration: 0.35, ease: [0.23, 1, 0.32, 1] }}
                className="h-full w-full"
              >
                {tabs[activeTab].content}
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.div>
        <div className="mt-5 sm:mt-6 flex flex-wrap justify-center gap-2 sm:gap-3">
          {tabs.map((tab, i) => (
            <motion.button
              key={tab.label}
              onClick={() => { prevTabRef.current = activeTab; setActiveTab(i) }}
              aria-pressed={activeTab === i}
              whileHover={reduce ? {} : { scale: 1.05, y: -2 }}
              whileTap={reduce ? {} : { scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 400, damping: 17 }}
              className={`rounded-lg px-4 sm:px-5 py-2.5 sm:py-3 text-xs sm:text-sm font-medium transition-all ${
                activeTab === i
                  ? 'bg-gold-500 text-gray-950 shadow-lg shadow-gold-200/50 hover:shadow-xl hover:shadow-gold-200/70'
                  : 'border border-gray-200 bg-white text-gray-600 hover:border-gold-400 hover:text-gold-700 hover:bg-gold-50/50'
              } focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 cursor-pointer`}
            >
              {tab.label}
            </motion.button>
          ))}
        </div>
      </div>
    </FadeIn>
  )
}

function DashboardPreview({ isAr }: { isAr: boolean }) {
  return (
    <div className="flex h-full flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gold-500 text-white"><Cross className="h-3.5 w-3.5" /></div>
        <span className="text-xs font-bold text-gray-700">COHEP</span>
        <div className="flex-1" />
        <div className="h-6 w-6 rounded-full bg-gray-100 flex items-center justify-center text-[9px] font-bold text-gray-500">SA</div>
      </div>
      <div className="flex flex-1 overflow-hidden">
        <div className="hidden sm:flex w-28 flex-col gap-1 border-e border-gray-100 bg-white p-2">
          {['Dashboard','Curriculum','Students','Attendance','Gamification'].map((item, i) => (
            <div key={item} className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${i === 0 ? 'bg-gold-50' : ''}`}>
              <div className={`h-2.5 w-2.5 rounded-sm ${i === 0 ? 'bg-gold-500' : 'bg-gray-200'}`} />
              <span className="text-[9px] text-gray-500 truncate">{isAr ? ['لوحة التحكم','المنهج','الطلاب','الحضور','التلعيب'][i] : item}</span>
            </div>
          ))}
        </div>
        <div className="flex-1 p-3 space-y-2.5 overflow-hidden">
          <div className="grid grid-cols-3 gap-2">
            {[{label: isAr ? 'الطلاب' : 'Students', val: '248', pct: 72}, {label: isAr ? 'نشطون اليوم' : 'Active Today', val: '42', pct: 55}, {label: isAr ? 'الحضور' : 'Attendance', val: '94%', pct: 88}].map((s, i) => (
              <div key={i} className="rounded-lg border border-gray-100 bg-white p-2.5">
                <div className="text-[9px] text-gray-400 mb-1">{s.label}</div>
                <div className="text-base font-bold text-gray-900">{s.val}</div>
                <div className="mt-1.5 h-1 w-full rounded-full bg-gray-100">
                  <div className="h-1 rounded-full bg-gold-400" style={{ width: `${s.pct}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-gray-100 bg-white p-3">
            <div className="text-[9px] font-medium text-gray-500 mb-2">{isAr ? 'تقدم الطلاب' : 'Student Progress'}</div>
            {[80, 65, 90, 45].map((w, i) => (
              <div key={i} className="flex items-center gap-2 mb-1.5">
                <div className="h-4 w-4 rounded-full bg-gray-100 flex items-center justify-center text-[7px] text-gray-400 font-bold">AB</div>
                <div className="flex-1 h-1.5 rounded-full bg-gray-100">
                  <div className="h-1.5 rounded-full bg-gold-400" style={{ width: `${w}%` }} />
                </div>
                <span className="text-[9px] text-gray-400">{w}%</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

function StudentsPreview({ isAr }: { isAr: boolean }) {
  const students = [
    { name: 'George Magdy', code: 'STU-001', level: 'L3', active: true },
    { name: 'Youstina Nader', code: 'STU-042', level: 'L5', active: true },
    { name: 'Mina Bishoy', code: 'STU-017', level: 'L8', active: true },
    { name: 'Mariam Talaat', code: 'STU-093', level: 'L2', active: false },
  ]
  return (
    <div className="flex h-full flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gold-500 text-white"><Cross className="h-3.5 w-3.5" /></div>
        <span className="text-xs font-bold text-gray-700">{isAr ? 'الطلاب' : 'Students'}</span>
        <div className="flex-1" />
        <div className="h-5 w-16 rounded bg-gold-500 text-center flex items-center justify-center text-[9px] text-white font-medium">{isAr ? '+ طالب' : '+ Add'}</div>
      </div>
      <div className="flex-1 p-3 overflow-hidden">
        <div className="rounded-lg border border-gray-100 bg-white overflow-hidden">
          <div className="grid grid-cols-4 border-b border-gray-100 bg-gray-50 px-3 py-2">
            {[isAr ? 'الاسم':'Name', isAr ? 'الكود':'Code', isAr ? 'المستوى':'Level', isAr ? 'الحالة':'Status'].map(h => (
              <span key={h} className="text-[9px] font-semibold text-gray-400 uppercase">{h}</span>
            ))}
          </div>
          {students.map((s, i) => (
            <div key={i} className="grid grid-cols-4 border-b border-gray-50 px-3 py-2.5 text-[10px] text-gray-700">
              <span className="font-medium truncate">{s.name}</span>
              <span className="text-gray-400">{s.code}</span>
              <span>{s.level}</span>
              <span><span className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ${s.active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>{s.active ? (isAr ? 'نشط':'Active') : (isAr ? 'غير نشط':'Inactive')}</span></span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function AttendancePreview({ isAr }: { isAr: boolean }) {
  const rows = [
    { name: 'George M.', status: 'Present', color: 'bg-green-50 text-green-700' },
    { name: 'Youstina N.', status: 'Present', color: 'bg-green-50 text-green-700' },
    { name: 'Mina B.', status: 'Late', color: 'bg-amber-50 text-amber-700' },
    { name: 'Mariam T.', status: 'Absent', color: 'bg-red-50 text-red-600' },
    { name: 'Bishoy H.', status: 'Present', color: 'bg-green-50 text-green-700' },
  ]
  const statusLabel = (s: string) => isAr ? {Present:'حضور',Late:'متأخر',Absent:'غائب'}[s] || s : s
  return (
    <div className="flex h-full flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gold-500 text-white"><Cross className="h-3.5 w-3.5" /></div>
        <span className="text-xs font-bold text-gray-700">{isAr ? 'الحضور' : 'Attendance'}</span>
      </div>
      <div className="flex-1 p-3 space-y-2 overflow-hidden">
        <div className="grid grid-cols-3 gap-2">
          {[{label: isAr?'حضور':'Present', val:'87%', cls:'text-green-600'},{label: isAr?'متأخر':'Late', val:'8%', cls:'text-amber-600'},{label: isAr?'غائب':'Absent', val:'5%', cls:'text-red-500'}].map((s, i) => (
            <div key={i} className="rounded-lg border border-gray-100 bg-white p-2 text-center">
              <div className={`text-sm font-bold ${s.cls}`}>{s.val}</div>
              <div className={`text-[9px] ${s.cls}`}>{s.label}</div>
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-gray-100 bg-white divide-y divide-gray-50">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2 px-3 py-2">
              <div className="h-5 w-5 rounded-full bg-gray-100 flex items-center justify-center text-[7px] font-bold text-gray-400">{r.name.split(' ').map(n=>n[0]).join('')}</div>
              <span className="flex-1 text-[10px] text-gray-700">{r.name}</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[9px] font-medium ${r.color}`}>{statusLabel(r.status)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function GamificationPreview({ isAr }: { isAr: boolean }) {
  const leaders = [
    { name: isAr ? 'مينا بيشوي' : 'Mina B.', xp: 2840, pct: 100 },
    { name: isAr ? 'جورج مجدي' : 'George M.', xp: 2510, pct: 88 },
    { name: isAr ? 'يستينا نادر' : 'Youstina N.', xp: 2180, pct: 77 },
    { name: isAr ? 'مريم طلعت' : 'Mariam T.', xp: 1950, pct: 69 },
  ]
  return (
    <div className="flex h-full flex-col bg-gray-50">
      <div className="flex items-center gap-3 border-b border-gray-100 bg-white px-4 py-2.5">
        <div className="flex h-6 w-6 items-center justify-center rounded-md bg-gold-500 text-white"><Cross className="h-3.5 w-3.5" /></div>
        <span className="text-xs font-bold text-gray-700">{isAr ? 'التلعيب' : 'Gamification'}</span>
        <div className="flex-1" />
        <div className="flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-medium text-amber-700">
          <Trophy className="h-2.5 w-2.5" /> 1,280 XP
        </div>
      </div>
      <div className="flex-1 p-3 space-y-2 overflow-hidden">
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-gray-100 bg-white p-3">
            <div className="text-[9px] text-gray-400 mb-1">{isAr ? 'الترتيب' : 'Rank'}</div>
            <div className="text-xl font-bold text-blue-600">#3</div>
            <div className="text-[9px] text-gray-400">{isAr ? 'من 42 طالب' : 'of 42 students'}</div>
          </div>
          <div className="rounded-lg border border-gray-100 bg-white p-3">
            <div className="text-[9px] text-gray-400 mb-1">{isAr ? 'نقاط XP' : 'Total XP'}</div>
            <div className="text-xl font-bold text-green-600">1,280</div>
            <div className="text-[9px] text-gray-400">{isAr ? 'هذا الفصل' : 'This term'}</div>
          </div>
        </div>
        <div className="rounded-lg border border-gray-100 bg-white p-3">
          <div className="text-[9px] font-medium text-gray-500 mb-2">{isAr ? 'قائمة المتصدرين' : 'Leaderboard'}</div>
          {leaders.map((l, i) => (
            <div key={i} className="flex items-center gap-2 mb-1.5">
              <span className="text-[9px] font-bold text-gray-400 w-3">{i+1}</span>
              <span className="text-[10px] text-gray-700 flex-1">{l.name}</span>
              <div className="w-16 h-1.5 rounded-full bg-gray-100">
                <div className="h-1.5 rounded-full bg-gold-400" style={{ width: `${l.pct}%` }} />
              </div>
              <span className="text-[9px] text-gray-400">{l.xp}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ─── MAIN PAGE COMPONENT ────────────────────────────────────────────────────

export default function Home() {
  const [lang, setLang] = useState<'en' | 'ar'>('en')
  const [scrolled, setScrolled] = useState(false)
  const [activeSection, setActiveSection] = useState<string>('')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [faqSearch, setFaqSearch] = useState('')
  const [subscribeStatus, setSubscribeStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')
  const [subscribeErrorMsg, setSubscribeErrorMsg] = useState('')
  const t = content[lang]
  const isAr = lang === 'ar'
  const reduce = useReducedMotion()

  useRevealOnScroll()

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 50)
    window.addEventListener('scroll', handleScroll, { passive: true })
    document.documentElement.lang = lang
    document.documentElement.dir = isAr ? 'rtl' : 'ltr'

    // Scroll-spy: track which section is in view
    const sectionIds = ['why', 'curriculum', 'open-source', 'features']
    const observers: IntersectionObserver[] = []
    sectionIds.forEach(id => {
      const el = document.getElementById(id)
      if (!el) return
      const observer = new IntersectionObserver(
        ([entry]) => { if (entry.isIntersecting) setActiveSection(id) },
        { rootMargin: '-20% 0px -70% 0px', threshold: 0 }
      )
      observer.observe(el)
      observers.push(observer)
    })

    return () => {
      window.removeEventListener('scroll', handleScroll)
      observers.forEach(o => o.disconnect())
    }
  }, [lang, isAr])

  // Note: site JSON-LD moved to the root layout (server component) so it can
  // carry the CSP nonce — inline scripts in client components are blocked.

  return (
    <div className={`min-h-screen bg-white ${isAr ? 'rtl' : 'ltr'}`} dir={isAr ? 'rtl' : 'ltr'}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-100 focus:rounded-lg focus:bg-gold-500 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-gray-950 focus:shadow-lg">
        {isAr ? 'تخطي إلى المحتوى' : 'Skip to content'}
      </a>

      {/* ── NAVBAR ──────────────────────────────────────────────────────── */}
      <header className={`sticky top-[env(safe-area-inset-top)] z-50 border-b transition-all duration-300 ${scrolled ? 'border-gray-200 bg-white/95 backdrop-blur-sm shadow-xs' : 'border-transparent bg-white/80 backdrop-blur-sm'}`}>
        <div className="mx-auto flex h-16 sm:h-20 max-w-7xl items-center justify-between px-3 sm:px-6 lg:px-8">
          <Link href="/" className="flex items-center gap-2 sm:gap-3 shrink-0">
            <Image src="/cohep-logo.png" alt="COHEP" width={72} height={72} priority className="h-14 sm:h-[72px] w-14 sm:w-[72px] rounded-lg sm:rounded-xl object-contain shadow-md sm:shadow-lg shadow-gold-200/50" />
            <span className="text-base sm:text-lg font-bold tracking-tight text-gray-900 hidden sm:block">COHEP</span>
          </Link>

          <nav className="hidden min-[1140px]:flex items-center gap-0.5" aria-label={isAr ? 'التنقل الرئيسي' : 'Main navigation'}>
            {[
              { href: '#why', label: t.nav.whyMatters },
              { href: '#curriculum', label: t.nav.curriculum },
              { href: '#open-source', label: t.nav.openSource },
              { href: '#features', label: t.nav.community },
            ].map(item => {
              const sectionId = item.href.replace('#', '')
              const isActive = activeSection === sectionId
              return (
                <a key={item.href} href={item.href} className={`whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive ? 'bg-gold-50 text-gold-700 font-semibold' : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'}`}>
                  {item.label}
                  {isActive && <span className="ms-1.5 inline-block h-1 w-1 rounded-full bg-gold-500 align-middle" />}
                </a>
              )
            })}
          </nav>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
              className="rounded-lg border border-gray-200 px-2.5 sm:px-3 py-2 sm:py-2.5 text-xs font-medium text-gray-600 hover:bg-gray-50 transition-colors"
              aria-label={lang === 'en' ? 'Switch to Arabic' : 'التبديل إلى الإنجليزية'}
            >
              {lang === 'en' ? 'عربي' : 'EN'}
            </button>
            <Link href="/student-portal/login" className="hidden min-[1140px]:block">
              <Button variant="ghost" size="lg" className="px-3 text-gray-600 whitespace-nowrap">{isAr ? 'دخول الطالب' : 'Student sign in'}</Button>
            </Link>
            <Link href="/auth/login" className="hidden md:block">
              <Button variant="ghost" size="lg" className="px-3 text-gray-600 whitespace-nowrap">{t.nav.signIn}</Button>
            </Link>
            <Link href="/auth/register" className="hidden sm:block">
              <Button size="lg" className="bg-gold-500 text-gray-950 hover:bg-gold-400 shadow-lg shadow-gold-200/50">{t.nav.getStarted}</Button>
            </Link>
            <Link href="/auth/register" className="sm:hidden" aria-label={t.nav.getStarted}>
              <Button size="sm" className="h-11 bg-gold-500 text-gray-950 hover:bg-gold-400 shadow-md shadow-gold-200/50 px-3 whitespace-nowrap">{isAr ? 'سجّل' : 'Register'}</Button>
            </Link>
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="flex min-[1140px]:hidden h-11 w-11 items-center justify-center rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors"
              aria-label={isAr ? 'فتح القائمة' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                {mobileMenuOpen ? <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></> : <><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></>}
              </svg>
            </button>
          </div>

          {mobileMenuOpen && (
            <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="absolute top-full left-0 right-0 border-b border-gray-200 bg-white shadow-lg min-[1140px]:hidden">
              <nav className="flex flex-col gap-1 p-4" aria-label={isAr ? 'التنقل الرئيسي' : 'Main navigation'}>
                {[
                  { href: '#why', label: t.nav.whyMatters },
                  { href: '#curriculum', label: t.nav.curriculum },
                  { href: '#open-source', label: t.nav.openSource },
                  { href: '#features', label: t.nav.community },
                ].map(item => {
                  const sectionId = item.href.replace('#', '')
                  const isActive = activeSection === sectionId
                  return (
                    <a
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center justify-between rounded-lg px-3 py-3 text-sm font-medium transition-colors ${isActive ? 'bg-gold-50 text-gold-700 font-semibold' : 'text-gray-600 hover:bg-gray-100'}`}
                    >
                      {item.label}
                      {isActive && <span className="h-1.5 w-1.5 rounded-full bg-gold-500 shrink-0" />}
                    </a>
                  )
                })}
                <hr className="my-1 border-gray-100" />
                <Link href="/auth/login" onClick={() => setMobileMenuOpen(false)} className="rounded-lg px-3 py-3 text-sm font-medium text-gray-600 hover:bg-gray-100">{t.nav.signIn}</Link>
                <Link href="/student-portal/login" onClick={() => setMobileMenuOpen(false)} className="rounded-lg px-3 py-3 text-sm font-medium text-gray-600 hover:bg-gray-100">{isAr ? 'دخول الطالب' : 'Student sign in'}</Link>
                <Link href="/auth/register" onClick={() => setMobileMenuOpen(false)} className="rounded-lg bg-gold-500 px-3 py-3 text-sm font-medium text-gray-950 text-center hover:bg-gold-400">{t.nav.getStarted}</Link>
              </nav>
            </motion.div>
          )}
        </div>
      </header>

      <main id="main-content">

        {/* ── HERO ──────────────────────────────────────────────────────── */}
        <section className="relative overflow-hidden bg-linear-to-b from-gray-950 via-gray-900 to-gray-900 min-h-[90dvh] flex items-center">
          <div className="hidden lg:block">
            <HeroAlpha />
            <HeroCross3D />
          </div>
          <CrossPatternBg className="text-gold-700" />
          <GradientOrbs />

          <div className="relative mx-auto max-w-7xl px-4 pt-20 pb-16 sm:pt-24 sm:pb-20 lg:px-8 w-full">
            <div className="max-w-3xl mx-auto text-center">

              <p
                className="reveal text-xs font-bold tracking-[0.2em] uppercase text-gold-300 mb-6"
                data-variant="up"
                style={{ transitionDelay: '0.05s' }}
              >
                {t.hero.eyebrow}
              </p>

              <h1
                className="reveal text-5xl sm:text-6xl lg:text-6xl font-bold tracking-tight text-white leading-[1.08] mb-6"
                data-variant="up"
                style={{ whiteSpace: 'pre-line', transitionDelay: '0.15s' }}
              >
                {t.hero.headline}
              </h1>

              <div
                className="reveal mb-8 border-s-2 border-gold-500/60 ps-5 sm:ps-6 text-start mx-auto max-w-2xl"
                data-variant="left"
                style={{ direction: isAr ? 'rtl' : 'ltr', borderLeft: isAr ? 'none' : undefined, borderRight: isAr ? '2px solid rgba(214, 166, 75, 0.6)' : undefined, paddingLeft: isAr ? '0' : undefined, paddingRight: isAr ? '1.25rem' : '0', transitionDelay: '0.3s' }}
              >
                <p className="text-base sm:text-xl text-gold-300 italic leading-relaxed font-light">{t.hero.quote}</p>
                <p className="mt-2 sm:mt-2.5 text-xs sm:text-sm text-gold-300/80 font-medium">{t.hero.quoteAttrib}</p>
              </div>

              <p
                className="reveal text-base sm:text-lg text-gray-400 leading-relaxed max-w-2xl mx-auto mb-7"
                data-variant="up"
                style={{ transitionDelay: '0.45s' }}
              >
                {t.hero.sub}
              </p>

              <div
                className="reveal flex flex-col sm:flex-row gap-2.5 sm:gap-3 justify-center mb-6 sm:mb-4"
                data-variant="up"
                style={{ transitionDelay: '0.55s' }}
              >
                <motion.a
                  href="/auth/register"
                  whileHover={reduce ? {} : { scale: 1.02 }}
                  whileTap={reduce ? {} : { scale: 0.98 }}
                  className="flex items-center justify-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 bg-linear-to-r from-gold-500 to-gold-600 hover:from-gold-400 hover:to-gold-500 text-gray-950 font-semibold rounded-xl shadow-xl shadow-gold-500/25 transition-all text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950 h-12 sm:h-auto"
                >
                  {t.hero.cta1} <ArrowRight className="h-4 w-4 rtl-flip" />
                </motion.a>
                <motion.a
                  href="/auth/login?demo=1"
                  whileHover={reduce ? {} : { scale: 1.02 }}
                  whileTap={reduce ? {} : { scale: 0.98 }}
                  className="flex items-center justify-center gap-2 px-6 sm:px-8 py-3 sm:py-3.5 border border-white/30 bg-white/5 hover:bg-white/10 hover:border-white/50 text-white font-semibold rounded-xl transition-all text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950 h-12 sm:h-auto"
                >
                  <PlayCircle className="h-4 w-4" aria-hidden="true" /> {t.hero.cta2}
                </motion.a>
                <motion.a
                  href="#platform-preview"
                  whileHover={reduce ? {} : { scale: 1.02 }}
                  whileTap={reduce ? {} : { scale: 0.98 }}
                  className="flex items-center justify-center gap-2 px-4 sm:px-5 py-3 sm:py-3.5 text-white/80 hover:text-white underline-offset-4 hover:underline font-medium rounded-xl transition-colors text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950 h-12 sm:h-auto"
                >
                  {t.hero.cta3} <ArrowRight className="h-4 w-4 rtl-flip" />
                </motion.a>
              </div>
            </div>
          </div>
        </section>

        {/* ── WHY ───────────────────────────────────────────────────────── */}
        <section id="why" aria-labelledby="why-heading" className="py-24 sm:py-32 relative bg-linear-to-b from-gray-950 to-gray-900 overflow-hidden">
          <CrossPatternBg className="text-gold-700" />
          <GradientOrbs />
          <div className="relative mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <FadeIn variant="up" className="text-center mb-14">
              <h2 id="why-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">{t.why.headline}</h2>
            </FadeIn>
            <div className="relative space-y-12 sm:space-y-14">
              {t.why.beats.map((beat, i) => (
                <FadeIn key={beat.num} variant="up" delay={i * 0.08}>
                  <motion.div
                    whileHover={reduce ? {} : { x: 4 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                    className="group relative border-s-2 border-gray-700/70 hover:border-gold-500/50 ps-6 sm:ps-8 transition-colors"
                  >
                    <motion.span
                      whileHover={reduce ? {} : { scale: 1.15, boxShadow: '0 0 20px 10px rgba(201, 160, 48, 0.3)' }}
                      transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                      className="absolute -inset-s-4 top-0.5 flex h-8 w-8 items-center justify-center rounded-full bg-gold-500 text-xs font-bold text-white shadow-lg shadow-gold-500/30 group-hover:bg-gold-400 transition-colors cursor-pointer"
                    >
                      {beat.num}
                    </motion.span>
                    <h3 className="text-xl sm:text-2xl font-bold tracking-tight text-white leading-tight group-hover:text-gold-300 transition-colors">{beat.headline}</h3>
                    <div className="mt-3 space-y-3">
                      {beat.body.split('\n\n').map((p, j) => {
                        const isPunchline = i === 0 && j === beat.body.split('\n\n').length - 1;
                        return (
                          <motion.p
                            key={j}
                            initial={{ opacity: 0.85 }}
                            whileHover={{ opacity: 1 }}
                            transition={{ duration: 0.2 }}
                            className={`text-base sm:text-lg leading-relaxed ${isPunchline ? 'text-gold-300 font-medium' : 'text-gray-300'} group-hover:text-gray-100 transition-colors`}
                          >
                            {p}
                          </motion.p>
                        );
                      })}
                    </div>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── KEY NUMBERS ───────────────────────────────────────────────── */}
        <section aria-label={isAr ? 'أرقام رئيسية' : 'Key numbers'} className="bg-gray-50 py-14 sm:py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-2 gap-6 lg:grid-cols-4">
              {t.stats.items.map((s, i) => (
                <FadeIn key={s.label} delay={i * 0.06} className="text-center">
                  <motion.div
                    whileHover={reduce ? {} : { y: -2, scale: 1.02 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                    className="rounded-lg p-4 transition-colors hover:bg-white hover:shadow-xs"
                  >
                    <motion.div
                      whileHover={reduce ? {} : { scale: 1.15, rotate: 5 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                      className="flex items-center justify-center mb-2"
                    >
                      <span className="text-3xl">{s.emoji}</span>
                    </motion.div>
                    <div className="text-3xl sm:text-4xl font-bold tracking-tight text-gold-600">{s.value}</div>
                    <p className="mt-1 text-xs sm:text-sm font-semibold text-gray-800">{s.label}</p>
                    <p className="mt-1.5 text-[11px] sm:text-xs text-gray-500 leading-snug">{s.context}</p>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── PHASE TRANSITION (Foundation → Invitation) ─────────────────── */}
        <section className="bg-gray-50 py-6 sm:py-8 border-t border-gray-200 flex items-center justify-center">
          <FadeIn>
            <a
              href="#audience-heading"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-burgundy-900 bg-burgundy-100 hover:bg-burgundy-200 rounded-lg transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-burgundy-500 focus-visible:ring-offset-2"
            >
              {isAr ? 'اكتشف من يخدمه COHEP' : 'Meet the people COHEP serves'}
              <ArrowRight className="h-4 w-4 rtl-flip" />
            </a>
          </FadeIn>
        </section>

        {/* ── WHO WE SERVE ──────────────────────────────────────────────── */}
        <section aria-labelledby="audience-heading" className="py-20 sm:py-28 bg-white">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-16" variant="up">
              <h2 id="audience-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">{t.audience.headline}</h2>
            </FadeIn>
            <div className="space-y-10 sm:space-y-16">
              {t.audience.cards.map((card, i) => (
                <FadeIn key={card.title} delay={i * 0.05} className="h-full">
                  <div className="grid items-center gap-8 lg:grid-cols-2 lg:gap-12">
                    <div className={i % 2 === 1 ? 'lg:order-2' : ''}>
                      <motion.div
                        whileHover={reduce ? {} : { scale: 1.1, rotate: -5 }}
                        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                        className="flex h-14 w-14 items-center justify-center rounded-2xl bg-linear-to-br from-gold-400 to-gold-600 text-white shadow-lg shadow-gold-200/50 cursor-pointer"
                      >
                        <card.icon className="h-7 w-7" />
                      </motion.div>
                      <p className="mt-5 text-xs font-semibold uppercase tracking-wider text-gold-700">{card.sub}</p>
                      <h3 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-gray-900">{card.title}</h3>
                      <p className="mt-3 text-base leading-relaxed text-gray-600">{card.desc}</p>
                    </div>
                    <motion.div
                      whileHover={reduce ? {} : { y: -4, boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)' }}
                      transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                      className="rounded-2xl border border-gray-200 bg-gray-50 p-6 sm:p-8 hover:border-gold-300 transition-colors"
                    >
                      <ul className="space-y-3.5">
                        {card.features.map((f, j) => (
                          <motion.li
                            key={f}
                            initial={{ opacity: 0, x: -10 }}
                            whileInView={{ opacity: 1, x: 0 }}
                            transition={{ delay: j * 0.05, duration: 0.3 }}
                            className="flex items-start gap-3 text-sm sm:text-base text-gray-700"
                          >
                            <CheckCircle2 className="h-5 w-5 text-gold-700 shrink-0 mt-0.5" />
                            {f}
                          </motion.li>
                        ))}
                      </ul>
                    </motion.div>
                  </div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── PLATFORM PREVIEW ──────────────────────────────────────────── */}
        <section id="platform-preview" aria-labelledby="preview-heading" className="py-20 sm:py-28 bg-gray-100 overflow-hidden">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-12" variant="up">
              <Eyebrow>{isAr ? 'نظرة على المنصة' : 'Platform Preview'}</Eyebrow>
              <h2 id="preview-heading" className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">
                {isAr ? 'شاهد المنصة أثناء العمل' : 'See the platform in action.'}
              </h2>
              <p className="mt-3 text-base text-gray-600">
                {isAr ? 'واجهة حقيقية مصممة للخدام وأولياء الأمور والطلاب' : 'A real interface designed for servants, parents, and students'}
              </p>
            </FadeIn>
            <div className="max-w-5xl mx-auto">
              <PreviewCarousel isAr={isAr} />
            </div>
          </div>
        </section>

        {/* ── PHASE TRANSITION (Invitation → Proof) ──────────────────────── */}
        <section className="bg-gray-100 py-6 sm:py-8 border-t border-gray-200 flex items-center justify-center">
          <FadeIn>
            <a
              href="#curriculum"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-burgundy-900 bg-burgundy-100 hover:bg-burgundy-200 rounded-lg transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-burgundy-500 focus-visible:ring-offset-2"
            >
              {isAr ? 'استكشف منهجنا الشامل' : 'Explore our complete curriculum'}
              <ArrowRight className="h-4 w-4 rtl-flip" />
            </a>
          </FadeIn>
        </section>

        {/* ── CURRICULUM ────────────────────────────────────────────────── */}
        <section id="curriculum" aria-labelledby="curriculum-heading" className="py-20 sm:py-28 relative bg-linear-to-b from-gray-950 to-gray-900 overflow-hidden">
          <CrossPatternBg className="text-gold-700" />
          <GradientOrbs />
          <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-12" variant="up">
              <h2 id="curriculum-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-white">{t.curriculum.headline}</h2>
              <p className="mt-3 text-base text-gray-400">{t.curriculum.sub}</p>
            </FadeIn>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4 mb-16">
              {t.curriculum.levels.map((level, i) => (
                <FadeIn key={level.range} delay={i * 0.1} className="h-full">
                  <motion.div
                    whileHover={reduce ? {} : { y: -4, scale: 1.02 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    className="h-full group relative overflow-hidden rounded-2xl border border-gray-700 bg-gray-800/60 p-5 hover:border-gold-500/40 hover:bg-gray-800 flex flex-col cursor-pointer"
                  >
                    <motion.div
                      className="absolute -right-8 -top-8 h-24 w-24 rounded-full bg-gold-500/10 blur-xl"
                      animate={{ opacity: [0.3, 0.5, 0.3] }}
                      transition={{ duration: 4, repeat: Infinity }}
                    />
                    <div className="relative">
                      <motion.div
                        whileHover={reduce ? {} : { scale: 1.2, rotate: 10 }}
                        transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                      >
                        <level.icon className="h-8 w-8 text-gold-400 mb-3" />
                      </motion.div>
                      <p className="text-xs font-bold text-gold-400 uppercase tracking-wider">{isAr ? 'مستوى' : 'Level'} {level.range}</p>
                      <h3 className="mt-1.5 text-lg font-bold text-white group-hover:text-gold-300 transition-colors">{level.title}</h3>
                      <p className="mt-1.5 text-sm text-gray-400 group-hover:text-gray-300 leading-relaxed transition-colors">{level.desc}</p>
                    </div>
                  </motion.div>
                </FadeIn>
              ))}
            </div>

            {/* Three pillars */}
            <FadeIn className="mx-auto max-w-2xl text-center mb-10" variant="up">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">{t.pillars.headline}</h2>
              <p className="mt-3 text-base text-gray-400">{t.pillars.sub}</p>
            </FadeIn>

            <div className="grid gap-5 lg:grid-cols-3">
              {t.pillars.items.map((p, i) => (
                <FadeIn key={p.title} delay={i * 0.1} className={i === 0 ? 'lg:col-span-1 lg:row-span-2 h-full' : 'lg:col-span-2 h-full'}>
                  <motion.div
                    whileHover={reduce ? {} : { y: -3, scale: 1.01 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    className={`h-full rounded-2xl border flex flex-col cursor-pointer group hover:shadow-lg transition-all ${
                      i === 0
                        ? 'border-gold-500/30 bg-linear-to-br from-gold-500/15 via-gray-800/60 to-gray-800/60 p-8 hover:border-gold-500/50'
                        : 'border-gray-700 bg-gray-800/60 p-7 hover:border-gold-600'
                    }`}
                  >
                    <motion.div
                      whileHover={reduce ? {} : { scale: 1.15, rotate: 5 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                      className="flex h-12 w-12 items-center justify-center rounded-xl bg-linear-to-br from-gold-400 to-gold-600 text-white shadow-lg shadow-gold-500/20 mb-4"
                    >
                      <p.icon className="h-6 w-6" />
                    </motion.div>
                    <h3 className={`font-bold text-white group-hover:text-gold-300 transition-colors ${i === 0 ? 'text-xl' : 'text-lg'}`}>{p.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-gray-400 group-hover:text-gray-300 transition-colors flex-1">{p.desc}</p>
                    <ul className={`mt-4 space-y-1.5 ${i === 0 ? '' : 'flex flex-wrap gap-x-6 gap-y-1.5'}`}>
                      {p.list.map(item => (
                        <li key={item} className="flex items-center gap-2 text-xs text-gray-400 group-hover:text-gray-300 transition-colors">
                          <CheckCircle2 className="h-3.5 w-3.5 text-gold-700 shrink-0" />
                          {item}
                        </li>
                      ))}
                    </ul>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── FORMATION ─────────────────────────────────────────────────── */}
        <section aria-labelledby="formation-heading" className="relative overflow-hidden bg-white py-28 sm:py-40">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 text-center">
            <FadeIn variant="scale">
              <svg className="mx-auto h-4 w-24" viewBox="0 0 96 16" fill="none" aria-hidden="true">
                <path d="M0 8h34M62 8h34" stroke="#C9A030" strokeWidth="1.5" strokeLinecap="round" />
                <rect x="45" y="3" width="6" height="6" transform="rotate(45 48 6)" fill="#C9A030" />
              </svg>
              <h2 id="formation-heading" className="mt-8 text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-gray-900 leading-[1.15]">
                {t.formation.headline}
              </h2>
              {t.formation.copticExample && (
                <p className="mt-6 text-4xl sm:text-5xl font-light text-gold-600 tracking-wide font-serif">
                  {t.formation.copticExample}
                </p>
              )}
              <div className="mt-8 max-w-2xl mx-auto">
                {t.formation.body.split('\n\n').map((p, i) => (
                  i === 0 ? (
                    <p key={i} className="text-base sm:text-lg leading-relaxed text-gray-600">{p}</p>
                  ) : (
                    <p key={i} className="mt-8 text-lg sm:text-xl font-semibold leading-relaxed text-gold-700">{p}</p>
                  )
                ))}
              </div>
            </FadeIn>
          </div>
        </section>

        {/* ── HOW IT WORKS ──────────────────────────────────────────────── */}
        <section aria-labelledby="how-heading" className="py-16 sm:py-20 bg-gray-100">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-12" variant="up">
              <h2 id="how-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900 text-balance">{t.howItWorks.headline}</h2>
              <p className="mt-3 text-base text-gray-600">{isAr ? 'أربع خطوات تفصل كنيستك عن التعلم الحي.' : 'Four steps stand between your church and living, lasting learning.'}</p>
            </FadeIn>
            {/* Compact stepper: vertical rail on mobile, horizontal on md+. Order is the information, so it stays an <ol>. */}
            <ol role="list" className="relative mx-auto grid max-w-5xl gap-8 md:grid-cols-4 md:gap-6">
              <span
                aria-hidden="true"
                className="absolute start-6 top-6 bottom-6 w-px bg-gold-700/25 md:bottom-auto md:end-6 md:h-px md:w-auto"
              />
              {t.howItWorks.steps.map((step, i) => (
                <li
                  key={step.num}
                  className="reveal relative flex gap-4 md:flex-col md:gap-5"
                  data-variant="up"
                  style={i ? { transitionDelay: `${i * 0.08}s` } : undefined}
                >
                  <div className="relative z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-gold-400 to-gold-600 text-white shadow-md shadow-gold-200/50 ring-8 ring-gray-100">
                    <step.icon className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold tracking-tight text-gray-900">
                      <span className="sr-only">{isAr ? `الخطوة ${i + 1}: ` : `Step ${i + 1}: `}</span>
                      {step.title}
                    </h3>
                    <p className="mt-1.5 max-w-xs text-base leading-relaxed text-gray-600">{step.desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── PHASE TRANSITION (Proof → Trust) ──────────────────────────── */}
        <section className="bg-gray-100 py-6 sm:py-8 border-t border-gray-200 flex items-center justify-center">
          <FadeIn>
            <a
              href="#open-source"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-burgundy-900 bg-burgundy-100 hover:bg-burgundy-200 rounded-lg transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-burgundy-500 focus-visible:ring-offset-2"
            >
              {isAr ? 'COHEP مفتوح المصدر وآمن' : 'Built open-source, built to last'}
              <ArrowRight className="h-4 w-4 rtl-flip" />
            </a>
          </FadeIn>
        </section>

        {/* ── OPEN SOURCE ───────────────────────────────────────────────── */}
        <section id="open-source" aria-labelledby="oss-heading" className="py-20 sm:py-28 relative bg-linear-to-b from-gray-950 to-gray-900">
          <CrossPatternBg className="text-gold-700" />
          <GradientOrbs />
          <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-12" variant="up">
              <h2 id="oss-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-white">{t.openSource.headline}</h2>
              <p className="mt-3 text-base text-gray-400">{t.openSource.sub}</p>
            </FadeIn>
            <div className="grid gap-4 sm:grid-cols-2 max-w-5xl mx-auto mb-10">
              {t.openSource.items.map((item, i) => (
                <FadeIn key={item.title} delay={i * 0.06} className="h-full">
                  <motion.div
                    whileHover={reduce ? {} : { x: 4, y: -2 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                    className="group rounded-xl border border-gray-700 bg-gray-800/60 hover:border-gold-500/30 hover:bg-gray-800 p-5 h-full flex items-start gap-4 cursor-pointer transition-colors"
                  >
                    <motion.div
                      whileHover={reduce ? {} : { scale: 1.15, rotate: 5 }}
                      transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                    >
                      <item.icon className="h-6 w-6 text-gold-400 shrink-0 mt-0.5" />
                    </motion.div>
                    <div>
                      <h3 className="text-sm font-bold text-white group-hover:text-gold-300 transition-colors">{item.title}</h3>
                      <p className="mt-1 text-xs text-gray-400 group-hover:text-gray-300 leading-relaxed transition-colors">{item.desc}</p>
                    </div>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
            <FadeIn className="text-center">
              <motion.a
                whileHover={reduce ? {} : { scale: 1.05 }}
                whileTap={reduce ? {} : { scale: 0.98 }}
                transition={{ type: 'spring', stiffness: 400, damping: 20 }}
                href="https://github.com/mero20000/cohep-platform"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-gold-500/30 px-6 py-3 text-sm font-medium text-gold-400 hover:bg-gold-500/10 hover:border-gold-500/50 transition-all focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950 cursor-pointer"
              >
                <GitBranch className="h-4 w-4" />
                {t.openSource.cta}
                <ArrowRight className="h-4 w-4 rtl-flip" />
              </motion.a>
            </FadeIn>
          </div>
        </section>

        {/* ── FEATURES ──────────────────────────────────────────────────── */}
        <section id="features" aria-labelledby="features-heading" className="py-20 sm:py-28 bg-gray-100">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-12" variant="up">
              <h2 id="features-heading" className="text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">{t.features.headline}</h2>
            </FadeIn>
            <div className="grid gap-6 lg:grid-cols-3">
              {t.features.groups.map((group, i) => (
                <FadeIn key={group.title} delay={i * 0.1} className="h-full">
                  <motion.div
                    whileHover={reduce ? {} : { y: -4, scale: 1.01 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    className="group h-full rounded-2xl border border-gray-200 bg-white p-6 shadow-xs hover:shadow-lg hover:border-gold-300 flex flex-col cursor-pointer transition-all"
                  >
                    <div className="flex items-center gap-3 mb-5">
                      <motion.div
                        whileHover={reduce ? {} : { scale: 1.15, rotate: 10 }}
                        transition={{ type: 'spring', stiffness: 300, damping: 15 }}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-linear-to-br from-gold-400 to-gold-600 text-white shadow-md shadow-gold-200/50"
                      >
                        <group.icon className="h-5 w-5" />
                      </motion.div>
                      <h3 className="text-base font-bold text-gray-900 group-hover:text-gold-700 transition-colors">{group.title}</h3>
                    </div>
                    <ul className="space-y-2.5 flex-1">
                      {group.items.map((item, j) => (
                        <motion.li
                          key={item}
                          initial={{ opacity: 0.85, x: -5 }}
                          whileHover={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.2 }}
                          className="flex items-start gap-2.5 text-sm text-gray-600 group-hover:text-gray-700 transition-colors"
                        >
                          <CheckCircle2 className="h-4 w-4 text-gold-700 shrink-0 mt-0.5" />
                          {item}
                        </motion.li>
                      ))}
                    </ul>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── FAQ ───────────────────────────────────────────────────────── */}
        <section aria-labelledby="faq-heading" className="py-20 sm:py-28 bg-white">
          <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="text-center mb-12" variant="up">
              <Eyebrow>{isAr ? 'أسئلة شائعة' : 'Frequently Asked Questions'}</Eyebrow>
              <h2 id="faq-heading" className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">{isAr ? 'أسئلة شائعة' : 'Common questions'}</h2>
            </FadeIn>

            <FadeIn className="mb-8" variant="up">
              <div className="relative">
                <input
                  type="text"
                  placeholder={isAr ? 'ابحث عن سؤال...' : 'Search questions...'}
                  value={faqSearch}
                  onChange={(e) => setFaqSearch(e.target.value)}
                  className="w-full px-4 sm:px-6 py-3 sm:py-4 rounded-xl border-2 border-gray-200 bg-white text-gray-900 placeholder:text-gray-500 focus:border-gold-500 focus:outline-hidden focus:ring-2 focus:ring-gold-500/20 transition-all"
                  aria-label={isAr ? 'ابحث عن أسئلة شائعة' : 'Search FAQ'}
                />
                <SearchIcon className="absolute end-4 sm:end-5 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400 pointer-events-none" />
              </div>
            </FadeIn>

            <div className="space-y-3">
              {t.faq
                .map((item, i) => ({ item, i }))
                .filter(({ item }) =>
                  item.q.toLowerCase().includes(faqSearch.toLowerCase()) ||
                  item.a.toLowerCase().includes(faqSearch.toLowerCase())
                )
                .map(({ item, i }) => (
                  <FadeIn key={item.q} delay={i * 0.04}>
                    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden hover:border-gold-300 hover:shadow-md transition-all">
                      <button
                        id={`faq-q-${i}`}
                        onClick={() => setOpenFaq(openFaq === i ? null : i)}
                        className="flex w-full items-center justify-between p-5 text-sm font-semibold text-gray-900 text-start focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 hover:bg-gold-50/50 transition-colors"
                        aria-expanded={openFaq === i}
                        aria-controls={`faq-panel-${i}`}
                      >
                        <span>{item.q}</span>
                        <ChevronRight className={`h-4 w-4 text-gray-500 shrink-0 transition-transform duration-200 rtl-flip ms-3 ${openFaq === i ? 'rotate-90' : ''}`} aria-hidden="true" />
                      </button>
                      <AnimatePresence initial={false}>
                        {openFaq === i && (
                          <motion.div
                            key="ans"
                            id={`faq-panel-${i}`}
                            role="region"
                            aria-labelledby={`faq-q-${i}`}
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
                            className="overflow-hidden border-t border-gray-100"
                          >
                            <p className="px-5 py-5 text-sm leading-relaxed text-gray-600 bg-gold-50/30">{item.a}</p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </FadeIn>
                ))}
              {t.faq.filter(item =>
                item.q.toLowerCase().includes(faqSearch.toLowerCase()) ||
                item.a.toLowerCase().includes(faqSearch.toLowerCase())
              ).length === 0 && (
                <FadeIn className="text-center py-12">
                  <p className="text-gray-500 text-sm">{isAr ? 'لم نجد نتائج. جرب بحثًا آخر.' : 'No results found. Try a different search.'}</p>
                </FadeIn>
              )}
            </div>
          </div>
        </section>

        {/* ── TESTIMONIALS (P2 Enhancement) ────────────────────────────── */}
        <section aria-labelledby="testimonials-heading" className="py-20 sm:py-28 bg-gray-50">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <FadeIn className="mx-auto max-w-2xl text-center mb-16" variant="up">
              <Eyebrow>{isAr ? 'صوت المجتمع' : 'Voices from the Community'}</Eyebrow>
              <h2 id="testimonials-heading" className="mt-3 text-3xl sm:text-4xl font-bold tracking-tight text-gray-900">
                {isAr ? 'ما يقول القادة الكنسيون' : 'Trusted by church leaders'}
              </h2>
            </FadeIn>

            <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  quote: isAr ? "COHEP غيّر طريقة تدريسنا للترانيم. الخدام لديهم الآن الأدوات التي كانوا يحتاجونها دائماً." : "COHEP has transformed how we teach hymns. Our servants finally have the tools they have always needed.",
                  author: isAr ? "الأنبا صموئيل" : "H.G. Bishop Samuel",
                  role: isAr ? "أسقف كنيسة قبطية بالقاهرة" : "Bishop of a Coptic Diocese",
                  icon: Church,
                },
                {
                  quote: isAr ? "كخادم، أنا أقدر الحرية والبساطة. لا توجد عوائق تقنية - فقط تعليم حقيقي." : "As a servant teacher, I appreciate the freedom and simplicity. No technical barriers - just real teaching.",
                  author: isAr ? "أب ديدموس" : "Fr. Didomos",
                  role: isAr ? "خادم بكنيسة الإسكندرية" : "Servant Teacher, Egypt",
                  icon: Users,
                },
                {
                  quote: isAr ? "بصفتي والداً، يمكنني الآن أن أرى بالضبط ما يتعلمه أطفالي. يشعرون بأن الكنيسة تقدّرهم." : "As a parent, I can now see exactly what my children are learning and how they are growing in faith.",
                  author: isAr ? "أم مريم" : "Maria (Parent)",
                  role: isAr ? "أم طالب في برنامج COHEP" : "Parent in COHEP program",
                  icon: Heart,
                },
              ].map((testimonial, i) => (
                <FadeIn key={testimonial.author} delay={i * 0.1} className="h-full">
                  <motion.div
                    whileHover={reduce ? {} : { y: -4 }}
                    transition={{ type: 'spring', stiffness: 300, damping: 20 }}
                    className="h-full rounded-2xl border border-gray-200 bg-white p-8 shadow-xs hover:shadow-lg transition-shadow"
                  >
                    <div className="mb-4 flex gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star key={i} className="h-4 w-4 fill-gold-400 text-gold-400" />
                      ))}
                    </div>
                    <Quote className="h-6 w-6 text-gold-300 mb-4" />
                    <p className="text-gray-700 leading-relaxed mb-6 italic">{testimonial.quote}</p>
                    <div className="flex items-center gap-3 pt-6 border-t border-gray-100">
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-gold-100">
                        <testimonial.icon className="h-6 w-6 text-gold-600" />
                      </div>
                      <div>
                        <p className="font-semibold text-gray-900">{testimonial.author}</p>
                        <p className="text-xs text-gray-500">{testimonial.role}</p>
                      </div>
                    </div>
                  </motion.div>
                </FadeIn>
              ))}
            </div>
          </div>
        </section>

        {/* ── PHASE TRANSITION (Trust → Action) ──────────────────────────── */}
        <section className="bg-gray-50 py-6 sm:py-8 border-t border-gray-200 flex items-center justify-center">
          <FadeIn>
            <a
              href="#cta-heading"
              className="inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-medium text-burgundy-900 bg-burgundy-100 hover:bg-burgundy-200 rounded-lg transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-burgundy-500 focus-visible:ring-offset-2"
            >
              {isAr ? 'جاهز للبدء؟' : 'Ready to get started?'}
              <ArrowRight className="h-4 w-4 rtl-flip" />
            </a>
          </FadeIn>
        </section>

        {/* ── CTA ───────────────────────────────────────────────────────── */}
        <section aria-labelledby="cta-heading" className="py-20 sm:py-28 relative bg-linear-to-b from-gray-950 to-gray-900">
          <CrossPatternBg className="text-gold-700" />
          <GradientOrbs />
          <div className="relative mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 text-center">
            <FadeIn variant="scale">
              <h2 id="cta-heading" className="text-3xl sm:text-4xl lg:text-5xl font-bold text-white leading-tight mb-4" style={{ whiteSpace: 'pre-line' }}>
                {t.cta.headline}
              </h2>
              <p className="text-base text-gray-400 max-w-xl mx-auto mb-8">{t.cta.sub}</p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center mb-5">
                <motion.a
                  href="/auth/register"
                  whileHover={reduce ? {} : { scale: 1.02 }}
                  whileTap={reduce ? {} : { scale: 0.98 }}
                  className={ctaPrimaryClass}
                >
                  {t.cta.btn1} <ArrowRight className="h-4 w-4 rtl-flip" />
                </motion.a>
                <a
                  href="https://github.com/mero20000/cohep-platform"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-8 py-3.5 text-gray-400 hover:text-gray-200 font-medium rounded-xl transition-all text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-950"
                >
                  {t.cta.btn3}
                </a>
              </div>
              <p className="text-xs text-gray-400">{t.cta.trust}</p>
            </FadeIn>
          </div>
        </section>

      </main>

      {/* ── FOOTER ────────────────────────────────────────────────────────── */}
      <footer className="border-t border-gray-200 bg-gray-50">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-3">
            <div>
              <Link href="/" className="flex items-center gap-3 mb-3">
                <Image src="/cohep-logo.png" alt="COHEP" width={56} height={56} className="h-14 w-14 rounded-lg object-contain shadow-md shadow-gold-200/50" />
                <span className="font-bold text-base text-gray-900">COHEP</span>
              </Link>
              <p className="text-sm text-gray-600 leading-relaxed">{t.footer.tagline}</p>
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-sm font-semibold text-gray-900 mb-1">{t.footer.linksLabel}</p>
              {t.footer.links.map(link => (
                <Link key={link.href} href={link.href} className="inline-block py-1.5 text-sm text-gray-600 hover:text-gray-900 transition-colors">{link.label}</Link>
              ))}
            </div>
            <div>
              <p className="text-sm font-semibold text-gray-900 mb-1">{t.footer.newsletter}</p>
              <p className="text-xs text-gray-600 mb-3">{t.footer.newsletterDesc}</p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault()
                  const fd = new FormData(e.currentTarget)
                  const email = fd.get('email') as string
                  setSubscribeStatus('loading')
                  try {
                    const res = await fetch((process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api') + '/newsletter/subscribe', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }),
                    })
                    if (!res.ok) throw new Error(`${res.status}`)
                    setSubscribeStatus('success')
                    ;(e.target as HTMLFormElement).reset()
                  } catch (err) {
                    setSubscribeStatus('error')
                    setSubscribeErrorMsg(String(err))
                  }
                }}
                className="flex gap-2"
              >
                <label htmlFor="footer-email" className="sr-only">{t.footer.emailLabel}</label>
                <input
                  id="footer-email"
                  name="email"
                  type="email"
                  required
                  placeholder={t.footer.emailPlaceholder}
                  className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-900 placeholder:text-gray-500 focus:border-gold-500 focus:outline-hidden focus:ring-2 focus:ring-gold-500/20"
                />
                <button type="submit" disabled={subscribeStatus === 'loading'} className="shrink-0 rounded-lg bg-gold-500 hover:bg-gold-400 px-3 py-2.5 text-sm font-medium text-gray-950 transition-colors disabled:opacity-50">
                  {subscribeStatus === 'loading' ? '…' : subscribeStatus === 'success' ? '✓' : t.footer.subscribeBtn}
                </button>
              </form>
              {subscribeStatus === 'success' && <p className="mt-1.5 text-xs text-green-600">{t.footer.subscribeSuccess}</p>}
              {subscribeStatus === 'error' && <p className="mt-1.5 text-xs text-red-500">{t.footer.subscribeError}</p>}
            </div>
          </div>
          <div className="mt-10 border-t border-gray-200 pt-6 text-center text-xs text-gray-600">
            {t.footer.copyright}
          </div>
        </div>
      </footer>
    </div>
  )
}
