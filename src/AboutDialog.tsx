import { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, History } from 'lucide-react'
import { version } from '../package.json'
import license from '../LICENSE?raw'
import changelog from './CHANGELOG.md?raw'
import { readChangelog } from './changelog'
import { Dialog, Select } from './ui'
import './about.css'

const repository = 'https://github.com/dermuedejones/kickerboard'
const releases = readChangelog(changelog)

function Changelog() {
  const [index,setIndex] = useState(0)
  const release = releases[index]
  return <details className="about-history">
    <summary><History size={17}/>Änderungsprotokoll<ChevronDown size={16}/></summary>
    <div className="release-skip">
      <button type="button" className="icon-btn" aria-label="Ältere Version" title="Ältere Version"
        disabled={index===releases.length-1} onClick={()=>setIndex(index+1)}><ChevronLeft size={18}/></button>
      <Select label="Version auswählen" value={String(index)} onChange={value=>setIndex(Number(value))}>
        {releases.map(({version,date},i)=><option key={version} value={i}>{version} · {date}</option>)}
      </Select>
      <button type="button" className="icon-btn" aria-label="Neuere Version" title="Neuere Version"
        disabled={index===0} onClick={()=>setIndex(index-1)}><ChevronRight size={18}/></button>
    </div>
    <div className="release-notes" aria-live="polite">
      <h3>{release.title}</h3>
      {release.sections.map(({name,items})=><section key={name}>
        <h4>{name}</h4>
        <ul>{items.map(item=><li key={item}>{item}</li>)}</ul>
      </section>)}
    </div>
  </details>
}

function AboutLink({ href, children }: { href:string, children:string }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">
    {children}<ArrowUpRight size={14} aria-hidden="true"/>
  </a>
}

export function AboutDialog() {
  return <Dialog title="Über Kickerboard">
    <div className="about-kickerboard">
      <div className="about-version">
        <img src="/mark.svg" alt="" width={42} height={42}/>
        <div>
          <strong>Version {version}</strong>
          <p>Turniere und Ranglisten für Tischkicker</p>
        </div>
      </div>
      <div className="about-links">
        <AboutLink href={repository}>GitHub</AboutLink>
        <AboutLink href={repository + '/releases'}>Versionen</AboutLink>
        <AboutLink href={repository + '/issues'}>Fehler melden</AboutLink>
      </div>
      <Changelog/>
      <h3>Kickerboard Community Licence 1.0</h3>
      <p>Du darfst eigene Turniere auch mit Startgeld veranstalten. Für den Verkauf der Software oder kostenpflichtiges Hosting für andere brauchst du eine gesonderte schriftliche Erlaubnis.</p>
      <p>Wer Kopien zum selbstständigen Betrieb weitergibt, muss auch den Quellcode samt Änderungen unter derselben Lizenz bereitstellen.</p>
      <details>
        <summary>Vollständiger Lizenztext (Englisch)</summary>
        <div lang="en">
          {license.trim().split(/\r?\n\s*\r?\n/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}
        </div>
      </details>
      <div className="about-links">
        <AboutLink href={repository + '/blob/main/LICENSE'}>Lizenz auf GitHub</AboutLink>
        <AboutLink href="/THIRD_PARTY_LICENSES.txt">Lizenzen Dritter</AboutLink>
      </div>
    </div>
  </Dialog>
}
