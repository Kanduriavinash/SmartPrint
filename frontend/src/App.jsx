import { useEffect, useState } from 'react'
import CustomerApp from './components/CustomerApp.jsx'
import AdminApp from './components/AdminApp.jsx'

function parseRoute(pathname) {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return { view: 'admin', machineSlug: null }
  }
  const mMatch = pathname.match(/^\/m\/([^/]+)\/?$/)
  if (mMatch) {
    return { view: 'customer', machineSlug: decodeURIComponent(mMatch[1]) }
  }
  return { view: 'customer', machineSlug: null }
}

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.pathname))

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.pathname))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = (path) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path)
    }
    setRoute(parseRoute(path))
  }

  if (route.view === 'admin') {
    return <AdminApp navigate={navigate} />
  }
  return <CustomerApp machineSlug={route.machineSlug} navigate={navigate} />
}
