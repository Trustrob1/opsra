/** LAPTOP-FIT-1: the height that takes a panel from where it starts to the bottom of the screen, so its buttons stay in view. */
import { useLayoutEffect, useState } from 'react'
import { fillHeight } from './fillLogic'

export function useFill(on, min = 400) {
  const [el, setEl] = useState(null)
  const [height, setHeight] = useState(null)
  useLayoutEffect(() => {
    if (!on || !el) return undefined
    const measure = () => {
      let top = el.getBoundingClientRect().top                                   // where it sits before any scrolling
      for (let p = el.parentElement; p; p = p.parentElement) top += p.scrollTop
      setHeight(fillHeight(window.innerHeight, top, min))
    }
    measure()
    window.addEventListener('resize', measure)
    const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)   // a banner appearing above moves it
    watch?.observe(document.body)
    return () => { window.removeEventListener('resize', measure); watch?.disconnect() }
  }, [el, on, min])
  return [setEl, on ? height : null]
}
