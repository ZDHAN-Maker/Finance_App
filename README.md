# Finance App

Personal and operational finance tracking web application built with React, TypeScript, and Supabase, featuring Telegram Bot integration, Excel export, and Android packaging via Capacitor.

## Overview

`finance-app` is a personal finance tracking application structured as a React + Vite Progressive Web App (PWA) backed by Supabase and Vercel Serverless Functions, with optional native Android builds through Capacitor.

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, React Router (`react-router-dom`)
- **Charts & Export:** Recharts, ExcelJS
- **Backend & Database:** Supabase (`@supabase/supabase-js`, `@supabase/ssr`), Vercel Serverless Functions (`@vercel/node`)
- **Mobile:** Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`)

## Project Structure

```text
Finance_App/
├── api/                 # Vercel serverless API functions & parser
├── src/                 # React + TypeScript frontend source code
├── supabase/            # Supabase configuration & database files
├── public/              # Static assets
├── android/             # Capacitor Android project
├── .env.example         # Environment variable template
├── capacitor.config.ts  # Capacitor configuration
├── tailwind.config.js   # Tailwind CSS configuration
├── vite.config.ts       # Vite configuration
├── vercel.json          # Vercel deployment configuration
└── package.json         # Project dependencies and scripts
```

## Local Setup

### Prerequisites
- Node.js `24.x`
- npm

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/ZDHAN-Maker/Finance_App
   cd Finance_App
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

3. Configure environment variables:
   ```bash
   cp .env.example .env.local
   ```
   Fill in your Supabase and API credentials in `.env.local`.

4. Start the development server:
   ```bash
   npm run dev
   ```

### Available Scripts

- `npm run dev` — Start Vite development server
- `npm run build` — Type-check and build for production (`tsc -b && vite build`)
- `npm run preview` — Preview production build locally
- `npm run typecheck` — Run TypeScript type checking
- `npm run typecheck:api` — Run TypeScript type checking for `api/`
- `npm run test:parser` — Run parser tests (`tsx api/_lib/parser.test.ts`)
- `npm run cap:sync` — Sync web assets with Capacitor
- `npm run cap:build` — Build web app and sync with Capacitor
