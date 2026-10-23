// 💰 급여 화면 점검: 로그인 → 급여 화면의 탭을 하나씩 열어 오류 없이 그려지는지 본다.
import { test, expect } from '@playwright/test';

const owner = { id: process.env.E2E_OWNER_ID, pw: process.env.E2E_OWNER_PW };
const staff = { id: process.env.E2E_STAFF_ID, pw: process.env.E2E_STAFF_PW };

async function login(page, acct) {
  await page.goto('/');
  await page.getByPlaceholder('아이디 또는 이메일').fill(acct.id);
  await page.getByPlaceholder('••••••••').fill(acct.pw);
  await page.getByPlaceholder('••••••••').press('Enter');
  await page.waitForLoadState('networkidle');
}

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|push|service worker/i.test(m.text())) errors.push(m.text()); });
  return errors;
}

test('원장님: 급여 관리 탭이 모두 열린다', async ({ page }) => {
  test.skip(!owner.id || !owner.pw, 'E2E_OWNER_ID, E2E_OWNER_PW 가 없으면 건너뜀');
  const errors = watchErrors(page);
  await login(page, owner);
  await page.goto('/salary');
  await expect(page.getByRole('heading', { name: /급여 관리/ })).toBeVisible();
  for (const tab of ['이번 달 현황', '손익표', '인력 관리', '결재, 근무', '서류함', '수정 기록', '설정', '기존 데이터 가져오기']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.waitForTimeout(800);
    await expect(page.locator('.animate-spin')).toHaveCount(0, { timeout: 15000 });
  }
  await page.getByRole('button', { name: '이번 달 현황', exact: true }).click();
  const first = page.locator('button:has-text("실수령")').first();
  if (await first.count()) {
    await first.click();
    await expect(page.getByText('원장님 부담')).toBeVisible();
  }
  expect(errors, errors.join('\n')).toEqual([]);
});

test('직원: 내 업무 화면의 탭이 모두 열린다', async ({ page }) => {
  test.skip(!staff.id || !staff.pw, 'E2E_STAFF_ID, E2E_STAFF_PW 가 없으면 건너뜀');
  const errors = watchErrors(page);
  await login(page, staff);
  await page.goto('/salary');
  await expect(page.getByRole('heading', { name: /내 업무/ })).toBeVisible();
  await expect(page.locator('.animate-spin')).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByText(/실수령/).first()).toBeVisible();
  for (const tab of ['결재', '서류', '내 기록', '급여']) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await page.waitForTimeout(800);
  }
  expect(errors, errors.join('\n')).toEqual([]);
});
