import React, { useLayoutEffect, useRef, useState } from 'react'
import { mediaFor, setPanel } from './disclosure'
import { mediaKey } from '../server/visibility'

function Subject({ asset, priority }) {
  const [failed, fail] = useState(false)
  const video = asset.kind === 'video'
  const motion = asset.src.endsWith('.gif')
  const [playing, play] = useState(false)
  const [reading, read] = useState(false)
  const control = useRef(null)
  const restore = useRef(false)
  // Loading errors elsewhere in the gallery must not pull focus away from the reader.
  function unavailable() {
    restore.current = document.activeElement === control.current
    fail(true)
  }
  function retry() {
    restore.current = true
    fail(false)
  }
  useLayoutEffect(() => {
    if (restore.current) control.current?.focus()
    else if (video && playing && !failed) {
      const player = control.current
      player.focus({ preventScroll: true })
      player.play().catch(() => {
        // Playback can be declined even for a working file. Leave its native controls usable.
        if (player === control.current && player.error) unavailable()
      })
    }
    restore.current = false
  }, [failed, playing, video])
  return (
    <figure data-media={asset.src}>
      {failed ? (
        <div>
          <p role="status">Media unavailable · {asset.alt}</p>
          <button type="button" ref={control} onClick={retry}>
            Retry media
          </button>
        </div>
      ) : video && !playing ? (
        <button type="button" aria-label={'Play video · ' + asset.alt} onClick={() => play(true)}>
          Play video
        </button>
      ) : video ? (
        <video
          ref={control}
          src={asset.src}
          controls
          playsInline
          preload="none"
          aria-label={asset.alt}
          onError={unavailable}
        />
      ) : motion && !playing ? null : (
        <img
          ref={motion ? undefined : control}
          tabIndex={motion ? undefined : -1}
          src={asset.src}
          alt={asset.alt}
          loading={priority ? 'eager' : 'lazy'}
          onError={unavailable}
        />
      )}
      {motion && !failed && (
        <button type="button" ref={control} onClick={() => play(!playing)}>
          {playing ? 'Stop animation' : 'Play animation'}
        </button>
      )}
      {(asset.caption || video || motion || asset.credit || asset.source) && (
        <figcaption>
          {asset.caption || asset.alt}
          {asset.credit && <small> · {asset.credit}</small>}
          {asset.source && (
            <>
              {' '}
              ·{' '}
              <a href={asset.source} rel="noreferrer" target="_blank">
                Source
              </a>
            </>
          )}
          {asset.transcript && (
            <div className="media-steps">
              <button
                type="button"
                aria-expanded={reading}
                aria-label={(reading ? 'Hide steps · ' : 'Read steps · ') + asset.alt}
                onClick={() => read(!reading)}
              >
                {reading ? 'Hide steps' : 'Read steps'}
              </button>
              {reading && (
                <ol>
                  {asset.transcript.map((line, i) => (
                    <li key={i} dir="auto">
                      {line}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </figcaption>
      )}
    </figure>
  )
}

// The hidden assets never enter the DOM. A one-time subject reveal does not
// grant a gallery reveal and changing gallery access never writes progress.
export function Media({ row, prefs, save, preview = false }) {
  if (!row?.media?.length) return null
  const key = mediaKey(row)
  const disclosed = prefs.shown?.includes(key)
  const separate = prefs.mode !== 'off' && (prefs.mode === 'strict' || row.media.some((m) => !m.safe))
  const visible = mediaFor(row, prefs, preview)
  const hero = visible.find((m) => m.kind === 'image' && !m.src.endsWith('.gif'))
  if (preview)
    return hero ? (
      <div className="media-gallery">
        <Subject key={hero.src} asset={hero} priority />
      </div>
    ) : null
  return (
    <div className="media-gallery">
      {separate && (
        <button
          type="button"
          aria-pressed={!!disclosed}
          onClick={() => save(setPanel(prefs, key, !disclosed))}
        >
          {disclosed ? 'Hide protected media' : 'Reveal protected media'}
        </button>
      )}
      {visible.map((m) => (
        <Subject key={key + ':' + m.src} asset={m} />
      ))}
    </div>
  )
}
