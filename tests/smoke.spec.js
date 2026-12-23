import { test, expect } from '@playwright/test';

test('Shows Tribes Radio as the app name', async ({ page }) => { 
    await page.goto('/')
    await expect(page.locator('#radioName')).toHaveText('Tribes Radio') 
})

test('Shows Shalawam as the initial greeting', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#npTitle')).toHaveText('Shalawam')
})

test('Shows 4 locked stations and 1 free station', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('#stations .lock')).toHaveCount(4)
    await expect(page.locator('#stations .free')).toHaveCount(1)
})

test('Clicking a locked station opens the subscribe box', async ({ page }) => {
    await page.goto('/')
    await page.locator('[data-i="2"]').click()
    await expect(page.locator('#modal')).toHaveClass(/open/)
})

test('Clicking a free station does not open the subscribe box', async ({ page }) => {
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

test('An unknown station does not break the page', async ({ page }) => {
    await page.goto('/?station=bogus')
    await expect(page.locator('#stations .lock')).toHaveCount(4)
    await expect(page.locator('#stations .free')).toHaveCount(1)
    await expect(page.locator('#miniTitle')).not.toBeEmpty()
})

// KAN-29 / TC-60: sign-in must not accept an email with no domain ending.
// The Supabase library is replaced with a stand-in, so these tests never send a real email.
async function openSignInWithFakeSupabase(page) {
    await page.route(/supabase-js/, route => route.fulfill({
        contentType: 'text/javascript',
        headers: { 'access-control-allow-origin': '*' },
        body: `
            window.sentTo = [];
            export const createClient = () => ({
                auth: {
                    getSession: async () => ({ data: { session: null } }),
                    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
                    signInWithOtp: async ({ email }) => { window.sentTo.push(email); return { error: null } },
                },
                from: () => { throw new Error('not used in this test') },
            });`,
    }))
    await page.goto('/')
    await page.waitForFunction(() => window.sentTo)
    await page.locator('#accountBtn').click()
}

for (const email of ['name@gma', 'name@gmail.', 'name@gmail.c', 'name@.com']) {
    test(`Sign-in rejects ${email}`, async ({ page }) => {
        await openSignInWithFakeSupabase(page)
        await page.locator('#email').fill(email)
        await page.locator('#sendLink').click()
        await expect(page.locator('#email-error')).toHaveText('Please enter your full email, like you@example.com.')
        await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true')
        await expect(page.locator('#email')).toBeFocused()
        await expect(page.locator('#sheet h3')).toHaveText('Sign in')
        expect(await page.evaluate(() => window.sentTo)).toEqual([])
    })
}

for (const email of ['name@gmail.com', 'first.last+tr@mail.example.co.uk']) {
    test(`Sign-in accepts ${email}`, async ({ page }) => {
        await openSignInWithFakeSupabase(page)
        await page.locator('#email').fill(email)
        await page.locator('#sendLink').click()
        await expect(page.locator('#sheet h3')).toHaveText('Check your email')
        expect(await page.evaluate(() => window.sentTo)).toEqual([email])
    })
}

test('Sign-in works after correcting a rejected email', async ({ page }) => {
    await openSignInWithFakeSupabase(page)
    await page.locator('#email').fill('name@gma')
    await page.locator('#sendLink').click()
    await expect(page.locator('#email-error')).toContainText('full email')
    await page.locator('#email').fill('name@gmail.com')
    await expect(page.locator('#email-error')).toBeEmpty()
    await expect(page.locator('#email')).not.toHaveAttribute('aria-invalid')
    await page.locator('#sendLink').click()
    await expect(page.locator('#sheet h3')).toHaveText('Check your email')
})

test('Sign-in asks for an email when it is left empty', async ({ page }) => {
    await openSignInWithFakeSupabase(page)
    await page.locator('#sendLink').click()
    await expect(page.locator('#email-error')).toHaveText('Please enter your email.')
    expect(await page.evaluate(() => window.sentTo)).toEqual([])
})

test('Feedback shows inline errors for an empty message and a bad email', async ({ page }) => {
    await page.goto('/')
    await page.locator('#feedbackBtn').click()
    await page.locator('#fbEmail').fill('name@gma')
    await page.locator('#fbSend').click()
    await expect(page.locator('#fbMsg-error')).toHaveText('Please write a message.')
    await expect(page.locator('#fbEmail-error')).toHaveText('Please enter your full email, like you@example.com.')
    await expect(page.locator('#fbMsg')).toBeFocused()
})
