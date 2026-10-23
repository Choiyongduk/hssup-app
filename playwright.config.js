// 배포 전 화면 점검 — `npm run e2e`
//   실제 Supabase 를 쓰므로 테스트는 화면을 둘러보기만 하고 데이터를 만들지 않는다.
//   계정은 환경변수로: E2E_OWNER_ID / E2E_OWNER_PW (원장님), E2E_STAFF_ID / E2E_STAFF_PW (급여 직원, 선택)
//   브라우저는 설치된 Chrome 을 쓴다 (따로 내려받지 않음).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    channel: process.env.E2E_CHANNEL || 'chrome',
    viewport: { width: 1280, height: 900 },
  },
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: 'npm run dev -- --port 5173 --strictPort',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 60000,
  },
});
