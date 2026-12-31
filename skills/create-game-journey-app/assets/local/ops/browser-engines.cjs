// Developer checks use Playwright's local browser builds and fresh contexts.
const supported = ['chromium', 'webkit', 'firefox']

function engines(choice = '1') {
  if (choice === 'all') return [...supported]
  if (choice === '1') return ['chromium']
  if (supported.includes(choice)) return [choice]
  throw new Error('Set JOURNEY_BROWSER to 1, chromium, webkit, firefox or all for a browser check.')
}

function deviceOptions(engine, width, height) {
  return {
    viewport: { width, height },
    // Firefox supports this touch viewport without mobile meta viewport emulation.
    ...(engine === 'firefox' ? {} : { isMobile: width < 768 }),
    hasTouch: width < 768,
  }
}

function launch(engine) {
  const runner = require('playwright-core')[engine]
  const executablePath = engine === 'chromium' ? process.env.CHROMIUM : runner.executablePath()
  return runner.launch({ executablePath })
}

// A blank WebKit page can open on Linux even with no working WebM decoder.
async function checkVideo(page, engine, sample) {
  const source = 'data:video/webm;base64,' + require('node:fs').readFileSync(sample, 'base64')
  let timer
  try {
    const decoded = page.evaluate(async (src) => {
      const movie = document.createElement('video')
      movie.muted = true
      movie.playsInline = true
      movie.src = src
      document.body.append(movie)
      await movie.play()
      movie.pause()
      return movie.videoWidth > 0 && movie.videoHeight > 0
    }, source)
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Playback timed out.')), 15000)
    })
    if (!(await Promise.race([decoded, deadline]))) throw new Error('Missing frame dimensions.')
  } catch (error) {
    throw new Error(
      engine +
        ' could not decode the WebM sample. Check video codecs, including GStreamer plugins for Linux WebKit. ' +
        error.message,
    )
  } finally {
    clearTimeout(timer)
  }
}

async function preflight(sample) {
  for (const engine of engines(process.env.JOURNEY_BROWSER)) {
    const browser = await launch(engine)
    try {
      const page = await browser.newPage(deviceOptions(engine, 320, 720))
      if (sample) await checkVideo(page, engine, sample)
      console.log(
        'Browser available · ' + engine + ' ' + browser.version() + (sample ? ' · WebM decoded' : ''),
      )
    } finally {
      await browser.close()
    }
  }
}

if (require.main === module) {
  preflight(process.argv[2]).catch((error) => {
    console.error('Browser check could not start. ' + error.message)
    process.exitCode = 1
  })
}

module.exports = { engines, deviceOptions, launch }
