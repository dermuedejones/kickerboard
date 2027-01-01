import type { ReactNode } from 'react'
import { Bell, ChevronRight, Ellipsis, Info, QrCode } from 'lucide-react'
import { GameShare } from './GameShare'
import { HeaderMenu } from './HeaderMenu'
import { AboutDialog } from './AboutDialog'
import { AppearanceButton, ModeButton } from './appearance'
import { LayoutButton } from './LayoutPicker'
import { PushPreference } from './notifications'
import { Dialog, useApp } from './ui'

export function HeaderOptions({management}:{management?:ReactNode}) {
  const { session, show } = useApp()
  return <HeaderMenu label="Weitere Optionen" button={<>
    <Ellipsis size={22}/>
    {management && session.requests.length > 0 && <span className="request-count">{session.requests.length}</span>}
    <span className="option-name">Weitere Optionen</span>
  </>}>
    {management && <div className="admin-options" role="group" aria-label="Administration">{management}</div>}
    <AppearanceButton/>
    <LayoutButton/>
    <ModeButton/>
    {session.playerId && <button type="button" aria-haspopup="dialog"
      onClick={() => show(<Dialog title="Benachrichtigungen"><PushPreference/></Dialog>)}>
      <Bell/>Benachrichtigungen<ChevronRight/>
    </button>}
    <button type="button" aria-haspopup="dialog" onClick={()=>show(<GameShare/>)}>
      <QrCode/>Spiel teilen<ChevronRight/>
    </button>
    <button type="button" className="about-option" aria-haspopup="dialog" onClick={() => show(<AboutDialog/>)}>
      <Info/>Über Kickerboard<ChevronRight/>
    </button>
  </HeaderMenu>
}
