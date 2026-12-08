import { ArrowDown, ArrowRight, ArrowUpRight, Activity, Clock3, HeartPulse, Moon, ShieldCheck, Sun, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useLive } from '@/store/live'

const steps = [
  { number: '01', title: 'Share the situation', copy: 'A few details help us understand what care is needed and how urgent it is.', icon: HeartPulse },
  { number: '02', title: 'See the whole picture', copy: 'MedRoute weighs travel time, hospital readiness and the care available right now.', icon: Activity },
  { number: '03', title: 'Move with confidence', copy: 'Everyone sees one clear recommendation, with the reasoning behind it.', icon: ArrowRight },
]

export function LandingPage() {
  const theme = useLive((state) => state.theme)
  const toggleTheme = useLive((state) => state.toggleTheme)

  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <Link to="/" className="landing-brand" aria-label="MedRoute home"><span className="brand-mark"><Activity size={18} /></span><span>medroute<span className="brand-ai">.ai</span></span></Link>
        <nav className="landing-links" aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#for-teams">For care teams</a></nav>
        <div className="landing-actions">
          <button className="theme-toggle" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme'} title="Switch theme">{theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
          <Link to="/login" className="nav-login">Log in</Link>
          <Link to="/signup" className="nav-signup">Get started <ArrowUpRight size={15} /></Link>
        </div>
      </header>

      <main>
        <section className="landing-hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="live-dot" /> SMARTER EMERGENCY CARE, TOGETHER</div>
            <h1>The right care.<br /><em>Without the wait.</em></h1>
            <p className="hero-lede">Every second matters. MedRoute helps emergency teams find the hospital best equipped for each patient, in real time.</p>
            <div className="hero-ctas"><Link to="/signup" className="primary-cta">Find the right route <ArrowRight size={17} /></Link><a className="text-cta" href="#how-it-works">See how it works <ArrowDown size={15} /></a></div>
            <div className="hero-proof"><div className="proof-avatars"><span>R</span><span>A</span><span>M</span></div><p>Built for the people who show up<br /><strong>when every minute matters.</strong></p></div>
          </div>
          <div className="hero-visual">
            <div className="hero-image" role="img" aria-label="Ambulance approaching a hospital at dusk" />
            <div className="image-shade" />
            <div className="floating-status"><span className="status-pulse"><Activity size={15} /></span><div><b>Care, in motion</b><small>One connected response</small></div><span className="status-arrow"><ArrowUpRight size={16} /></span></div>
            <div className="route-pill"><span className="route-line" /><span>Route intelligence <b>LIVE</b></span></div>
            <div className="hero-index">01 <span>/</span> 03</div>
          </div>
          <div className="hero-side-note">A clearer path through the unexpected <span>↘</span></div>
        </section>

        <section className="trust-strip" aria-label="MedRoute benefits"><div><Clock3 /><span><b>Minutes matter</b><small>Make each one count</small></span></div><i /><div><ShieldCheck /><span><b>Decisions with context</b><small>See the why, not just where</small></span></div><i /><div><Zap /><span><b>One shared picture</b><small>From dispatch to bedside</small></span></div><p>DESIGNED FOR REAL-WORLD CARE</p></section>

        <section className="how-section" id="how-it-works">
          <div className="section-heading"><div><div className="eyebrow">A BETTER WAY TO GET THERE</div><h2>When care connects,<br /><em>better things happen.</em></h2></div><p>Choosing a destination is more than a distance calculation. MedRoute brings the details together so teams can act on what matters now.</p></div>
          <div className="steps-grid">{steps.map(({ number, title, copy, icon: Icon }) => <article className="step-card" key={number}><div className="step-top"><span>{number}</span><Icon size={20} /></div><h3>{title}</h3><p>{copy}</p><span className="step-rule" /></article>)}</div>
        </section>

        <section className="team-section" id="for-teams">
          <div className="team-image" role="img" aria-label="Emergency physician and paramedic coordinating care" />
          <div className="team-copy"><div className="eyebrow">MADE FOR THE MOMENTS THAT MATTER</div><h2>Better decisions<br />are a <em>team effort.</em></h2><p>Dispatchers, ambulance crews and hospital teams deserve the same clear view. MedRoute keeps everyone in sync from first call to handover.</p><Link to="/signup" className="inline-link">Meet your workspace <ArrowUpRight size={16} /></Link></div>
          <div className="team-detail-image" role="img" aria-label="Care team coordinating hospital capacity" />
        </section>

        <section className="closing-cta"><span>CARE DOESN'T WAIT. NEITHER SHOULD CLARITY.</span><h2>Make the next move<br /><em>the right one.</em></h2><Link to="/signup" className="primary-cta">Get started with MedRoute <ArrowRight size={17} /></Link></section>
      </main>

      <footer className="landing-footer"><Link to="/" className="landing-brand"><span className="brand-mark"><Activity size={17} /></span><span>medroute<span className="brand-ai">.ai</span></span></Link><p>Helping care find its way.</p><span>© {new Date().getFullYear()} MedRoute AI</span></footer>
    </div>
  )
}
