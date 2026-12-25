/**
 * Lists too long to all be on the page: that there are rows wherever one looks, and that
 * one stays where one was, which only a browser that lays them out can tell.
 */
import path from 'node:path'
import { configure, expect, menuItem, openSidebar, play, test } from './app'
import { fillWithTracks } from './music'


test('keeps group headings in view, and one\'s place when regrouping', async ({ running: { page }, sandbox }) => {
  const crowded = path.join(sandbox.root, 'albums')
  await fillWithTracks(crowded, 400)
  await configure(page, crowded)
  await expect(page.locator('.library-status')).toContainText('400 tracks')

  const groupBy = (name: string) =>
    page.getByRole('group', { name: 'Group tracks by' }).getByText(name)
      .click()

  /** The first heading and the first row showing below the column header. */
  const top = () =>
    page.evaluate(() => {
      const { bottom } = document.querySelector('.track-header')!.getBoundingClientRect()
      // Only the line with the name: an album's cover reaches further down, beside the rows.
      const heading = Array.from(document.querySelectorAll('.track-group-heading'), element => {
        const { top } = element.getBoundingClientRect()
        return { top, bottom: top + Number.parseFloat(getComputedStyle(element).getPropertyValue('--group-h')) }
      })
        .find(box =>
          box.bottom > bottom)
      const line = Math.max(bottom, heading && heading.top <= bottom + 1 ? heading.bottom : 0)
      const row  = Array.from(document.querySelectorAll('.track-row')).find(element =>
        element.getBoundingClientRect().bottom > line + 1)
      return { heading: heading && Math.round(heading.top - bottom), title: row?.querySelector('.col-title')?.textContent }
    })

  await groupBy('Album')
  await page.locator('.track-scroll').evaluate(element =>
    element.scrollTo(0, 5000))
  await expect.poll(async () =>
    (await top()).heading).toBeLessThanOrEqual(0)

  const { title } = await top()
  expect(title).toBeTruthy()

  await groupBy('None')
  await expect.poll(async () =>
    (await top()).title).toBe(title)
  await groupBy('Artist')
  await expect.poll(async () =>
    (await top()).title).toBe(title)
})

// A long list is arranged a moment after the folders above it come or go, and a short
// one in the same go. Each has once been left without rows where the other was not.
for (const [ count, shown ] of [[ 1200, '1,200' ], [ 2400, '2,400' ]] as const)
  test(`has rows wherever a list of ${shown} is, whatever comes and goes above it`, async ({ running: { page }, sandbox }) => {
    const nested = path.join(sandbox.root, 'nested')
    await fillWithTracks(nested, count, 400)
    await configure(page, nested)
    await expect(page.locator('.library-status')).toContainText(`${shown} tracks`, { timeout: 30_000 })
    await openSidebar(page)
    await page.getByRole('treeitem', { name: 'nested' }).click()

    const list    = page.locator('.track-scroll')
    const folders = page.locator('.folder-entry')
    const group   = async (by: string) =>
      await page.locator('.toolbar-controls label', { hasText: by }).click()

    const scrollTo = async (offset: number) =>
      await list.evaluate((element, top) =>
        new Promise(resolve => {
          element.addEventListener('scroll', () =>
            requestAnimationFrame(() =>
              requestAnimationFrame(resolve)), { once: true })
          element.scrollTop = top
        }), offset)

    /** As far down as can be seen there is a row, a heading, or the gap between two groups. */
    const expectNoGaps = async () =>
      await expect.poll(async () =>
        await list.evaluate(element => {
          const { left, bottom } = element.getBoundingClientRect()
          return [ 30, 60, 90, 120, 150, 180, 300, 400 ].filter(distance =>
            !document.elementFromPoint(left + 200, bottom - distance)
              ?.closest('.track-row, .track-group-heading, .folder-entry')).length
        })).toBeLessThan(2)

    await expect(folders.first()).toBeVisible()
    await page.getByRole('columnheader', { name: 'Artist' }).click()
    await scrollTo(1000)
    await group('Album')
    await expect(folders).toHaveCount(0)
    await expectNoGaps()

    // Opened like this, the list has never seen how tall one of its folders is.
    await page.locator('.playlist-list button', { hasText: 'Last played' }).click()
    await page.getByRole('treeitem', { name: 'nested' }).click()
    await expect(page.locator('.track-group-heading').first()).toBeVisible()
    await scrollTo(9000)
    await group('None')
    await expect(page.locator('.track-group-heading')).toHaveCount(0)
    await expectNoGaps()
  })

test('stays where it was in a long list that was left and come back to, when something in it changes', async ({ running: { page }, sandbox }) => {
  const long = path.join(sandbox.root, 'long')
  await fillWithTracks(long, 2400)
  await configure(page, long)
  await expect(page.locator('.library-status')).toContainText('2,400 tracks', { timeout: 30_000 })
  await openSidebar(page)
  await page.getByRole('treeitem', { name: 'long' }).click()
  await page.locator('.breadcrumbs').getByRole('button', { name: 'Library' })
    .click()

  const list = page.locator('.track-scroll')
  await expect(page.locator('.track-row').first()).toBeVisible()
  await list.evaluate(element => {
    element.scrollTop = 30_000
    // Every offset it is ever at from here on.
    Object.assign(globalThis, { seen: [] as number[] })
    element.addEventListener('scroll', () =>
      (globalThis as unknown as { seen: number[] }).seen.push(element.scrollTop))
  })
  await page.waitForTimeout(400)

  const track = page.locator('.track-row').nth(12)
  await track.click({ button: 'right' })
  await menuItem(page, 'Edit tags').click()
  await page.getByRole('textbox', { name: 'Genre' }).fill('Edited')
  await page.getByRole('button', { name: 'Save Changes' }).click()
  await expect(page.locator('.notice')).toContainText('Saved')
  await page.waitForTimeout(400)

  expect(await page.evaluate(() =>
    Math.min(...(globalThis as unknown as { seen: number[] }).seen))).toBeGreaterThan(29_000)
  await expect(page.locator('.track-row').nth(12)).toBeVisible()
})

test('goes to the song that is playing, past however many folders', async ({ running: { page }, sandbox }) => {
  const nested = path.join(sandbox.root, 'nested')
  await fillWithTracks(nested, 900, 400)
  await configure(page, nested)
  await expect(page.locator('.library-status')).toContainText('900 tracks', { timeout: 30_000 })
  await openSidebar(page)

  await page.locator('.titlebar-search input').fill('song 450')
  await play(page, 'Song 450')
  await page.locator('.app-player').getByRole('button', { name: 'Pause' })
    .click()
  await page.locator('.titlebar-search input').fill('')

  // Each of these is a list of its own, that starts at its top.
  await page.locator('.playlist-list button', { hasText: 'Last played' }).click()
  await page.getByRole('treeitem', { name: 'nested' }).click()
  await expect(page.locator('.track-row[aria-current="true"]')).toBeInViewport({ ratio: 1 })
})

// What is far away is not in the page until it has been scrolled to.
test('goes to the ends of long lists from the keyboard', async ({ running: { page }, sandbox }) => {
  const crowded = path.join(sandbox.root, 'folders')
  await fillWithTracks(crowded, 900, 300)
  await configure(page, crowded)
  await expect(page.locator('.library-status')).toContainText('900 tracks')

  const focused = page.locator(':focus')
  await page.locator('.track-row').first()
    .click()
  await page.keyboard.press('End')
  await expect(focused).toHaveAttribute('data-track-id', /Song 899/)
  await expect(focused).toBeInViewport()
  await page.keyboard.press('Home')
  await expect(focused).toHaveAttribute('data-track-id', /Song 0/)
  await expect(focused).toBeInViewport()

  await openSidebar(page)
  await page.getByRole('treeitem', { name: 'folders' }).focus()
  await page.keyboard.press('End')
  await expect(focused).toHaveAttribute('data-tree-path', /Artist 299/)
  await expect(focused).toBeInViewport()
  expect(await page.getByRole('treeitem').count()).toBeLessThan(100)
  await page.keyboard.press('Home')
  await expect(focused).toHaveAttribute('data-tree-path', /folders$/)
})

test('comes back to where one was', async ({ running: { page }, sandbox }) => {
  const nested = path.join(sandbox.root, 'nested')
  await fillWithTracks(nested, 400, 10)
  await configure(page, nested)
  await expect(page.locator('.library-status')).toContainText('400 tracks')
  await openSidebar(page)

  const scroller = page.locator('.track-scroll')
  const top      = async () =>
    await scroller.evaluate(element =>
      element.scrollTop)
  await scroller.evaluate(element =>
    element.scrollTo(0, 6000))

  const inView = page.locator('.track-row').nth(12)
  await expect(inView).toBeInViewport()

  await page.getByRole('treeitem', { name: 'nested' }).click()
  await expect.poll(top).toBe(0)

  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect.poll(top).toBe(6000)
  await expect(inView).toBeInViewport()

  await page.keyboard.press('Alt+ArrowRight')
  await expect.poll(top).toBe(0)
})

// Those are above a list that is only put together a moment after they are there.
test('comes back to where one was among the folders, however long the list below', async ({ running: { page }, sandbox }) => {
  const nested = path.join(sandbox.root, 'nested')
  await fillWithTracks(nested, 2400, 60)
  await configure(page, nested)
  await expect(page.locator('.library-status')).toContainText('2,400 tracks', { timeout: 30_000 })
  await openSidebar(page)
  await page.getByRole('treeitem', { name: 'nested' }).click()

  // The list that was there until now has folders in it as well.
  const folders = page.locator('.folder-entry')
  await expect(folders.filter({ hasText: /^Artist 0/ })).toBeVisible()
  await page.locator('.track-scroll').evaluate(element =>
    element.scrollTo(0, 700))
  await expect(folders.filter({ hasText: /^Artist 30/ })).toBeInViewport()

  // By where it is, for Playwright would scroll to what it is to click.
  const box = await folders.filter({ hasText: /^Artist 30/ }).boundingBox()
  await page.mouse.dblclick(box!.x + 100, box!.y + box!.height / 2)
  await expect(page.locator('.breadcrumbs')).toContainText('Artist 30')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect.poll(async () =>
    await page.locator('.track-scroll').evaluate(element =>
      element.scrollTop)).toBe(700)
})

test('goes to what is playing, wherever one has got to since', async ({ running: { page }, sandbox }) => {
  const long = path.join(sandbox.root, 'long')
  await fillWithTracks(long, 2400, 30)
  await configure(page, long)
  await expect(page.locator('.library-status')).toContainText('2,400 tracks', { timeout: 30_000 })

  const search = page.locator('.titlebar-search input')
  await search.fill('"song 1234"')
  await expect(page.locator('.track-row')).toHaveCount(1)
  await play(page, 'Song 1234')
  await page.locator('.app-player').getByRole('button', { name: 'Pause' })
    .click()
  await search.fill('-song')

  const playing = page.locator('.track-row[aria-current="true"]')
  const show    = async () => {
    await page.keyboard.press('ControlOrMeta+j')
    await expect(playing).toBeInViewport({ ratio: 1 })
    await expect(playing).toBeFocused()
  }
  await show()
  await expect(search).toHaveValue('')

  // In a group that is folded away, along with all the others.
  await page.getByRole('group', { name: 'Group tracks by' }).getByText('Artist')
    .click()
  await page.locator('.group-toggle').first()
    .click({ modifiers: [ 'Alt' ]})
  await expect(page.locator('.track-row')).toHaveCount(0)
  await show()
})

test('has the sections of the sidebar where they were dragged', async ({ running: { page }}) => {
  await openSidebar(page)

  const headings = page.locator('.sidebar-sections summary')
  await headings.filter({ hasText: 'Playlists' }).dragTo(headings.first(), { targetPosition: { x: 40, y: 4 }})
  await expect(headings).toHaveText([ 'Playlists', 'Playback', 'Collections', 'Folders' ])

  await page.reload()
  await expect(headings).toHaveText([ 'Playlists', 'Playback', 'Collections', 'Folders' ])
})
