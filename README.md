# Commerce Platform

A multi-tenant commerce operating system for merchants, social sellers, SMEs and retailers. Initial market focus: Nigeria, with an architecture designed to expand across Africa and globally.

## Foundation included
- Next.js App Router + TypeScript
- Responsive merchant dashboard starter
- PostgreSQL/Supabase-compatible multi-tenant schema and RLS policies
- Environment template (no secrets)
- Vitest test setup and GitHub Actions CI

## Local development
```bash
npm install
cp .env.example .env.local
npm run dev
```

The UI starter runs without external services. Configure a **dedicated commerce Supabase project** before enabling auth or persistence. Never point this project at Aivanta's database.

## Checks
```bash
npm run lint
npm test
npm run build
```

## Security baseline
- Merchant-owned records are scoped by workspace.
- RLS is enabled for tenant-owned tables.
- Payment state changes are reserved for verified server-side provider events.
- Secrets belong in environment variables, never Git.
