import { test, expect } from '@playwright/test';

test('shows Tribes Radio as the app name', async ({ page }) => { 
    await page.goto('/')
    await expect(page.locator('#radioName')).toHaveText('Tribes Radio') 
})

test('shows Shalawam as the initial greeting', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#npTitle')).toHaveText('Shalawam')
})

test('shows 4 locked stations and 1 free station', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#stations .lock')).toHaveCount(4)
    await expect(page.locator('#stations .free')).toHaveCount(1)
})

test('clicking a locked station opens the subscribe box', async ({ page }) => {
    await page.goto('/')
    await page.locator('[data-i="2"]').click()
    await expect(page.locator('#modal')).toHaveClass(/open/)
})

test('clicking a free station does not open the subscribe box', async ({ page }) => {
    await page.goto('/')
    await page.locator('.free').click()
    await expect(page.locator('#modal')).not.toHaveClass(/open/)
})

test('The deep link goes to the right station', async ({ page }) => {
    await page.goto('/?station=rnb')
    await expect(page.locator('#miniTitle')).toContainText('R&B / Soul')
})

test('Nothing Autoplays', async ({ page }) => {
    await page.goto('/?station=rnb')
    await expect(page.locator('#npLabel')).toContainText('Ready')
})

test('An unkown station does not break the page', async ({ page }) => {
    await page.goto('/?station=bogus')
    await expect(page.locator('#stations .lock')).toHaveCount(4)
    await expect(page.locator('#stations .free')).toHaveCount(1)
    await expect(page.locator('#miniTitle')).not.toBeEmpty()
})