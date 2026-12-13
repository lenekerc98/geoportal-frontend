import React, { useState, useEffect, useContext, useCallback } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { Map, BarChart2, Users, Settings, LogOut, Menu, Moon, Sun, Shield, Building2, FolderGit2, FileText, ChevronDown, ChevronRight, FileSpreadsheet, Layers } from 'lucide-react';
import { AppContext } from '../../context/AppContext';
import { API_URL, safeDecodeJwt } from '../../services/api';
import { checkPermiso } from '../../utils/permisos';
import SandboxBanner from '../SandboxBanner';
import { performLogout } from '../../utils/session';

const SystemHealthIndicator = ({ collapsed }) => {
  const [health, setHealth] = useState({ api: 'PENDING', database: 'PENDING', storage: 'PENDING', storage_mode: (import.meta.env.VITE_STORAGE_MODE || 's3').toLowerCase() });
  const [isOpen, setIsOpen] = useState(false);
  const [userRole, setUserRole] = useState('');

  useEffect(() => {
    const checkHealth = async () => {
      try {
        const res = await fetch(`${API_URL}/api/system/health`);
        if (res.ok) {
          const data = await res.json();
          setHealth(data);
        } else {
          setHealth({ api: 'ERROR', database: 'ERROR', storage: 'ERROR' });
        }
      } catch (e) {
        setHealth({ api: 'ERROR', database: 'ERROR', storage: 'ERROR' });
      }
    };

    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, []);

  const isAllOk = health.api === 'OK' && health.database === 'OK' && health.storage === 'OK';
  const hasError = health.api === 'ERROR' || health.database.startsWith('ERROR') || health.storage.startsWith('ERROR');

  const statusColor = isAllOk ? 'var(--success)' : (hasError ? 'var(--danger)' : 'var(--warning)');

  useEffect(() => {
    const token = localStorage.getItem('catastro_token');
    if (token) {
      const payload = safeDecodeJwt(token);
      if (payload) {
        setUserRole(payload.role || '');
      }
    }
  }, []);

  if (collapsed) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: '10px 0', borderTop: '1px solid var(--sidebar-border)' }} title="Status Sistema">
        <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: statusColor, boxShadow: `0 0 8px ${statusColor}` }}></div>
      </div>
    );
  }

  return (
    <div style={{ padding: '12px 15px', borderTop: '1px solid var(--sidebar-border)', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
      <div
        onClick={() => setIsOpen(!isOpen)}
        style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div style={{ width: '9px', height: '9px', borderRadius: '50%', backgroundColor: statusColor, boxShadow: `0 0 8px ${statusColor}` }}></div>
          <span style={{ fontWeight: 'bold', color: 'var(--text-main)' }}>Status Sistema</span>
        </div>
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </div>

      {isOpen && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingLeft: '17px', marginTop: '8px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>API Backend:</span>
            <span style={{ color: health.api === 'OK' ? 'var(--success)' : 'var(--danger)', fontWeight: 'bold' }}>{health.api}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }} title={userRole === 'superadmin' && health.database !== 'OK' ? health.database : undefined}>
            <span>Base de Datos:</span>
            <span style={{ color: health.database === 'OK' ? 'var(--success)' : 'var(--danger)', fontWeight: 'bold' }}>{health.database === 'OK' ? 'OK' : 'ERROR'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }} title={userRole === 'superadmin' && health.storage !== 'OK' ? health.storage : undefined}>
            <span>Almacenamiento:</span>
            <span style={{ color: health.storage === 'OK' ? 'var(--success)' : 'var(--danger)', fontWeight: 'bold' }}>{health.storage === 'OK' ? 'OK' : 'ERROR'}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between' }} title={userRole === 'superadmin' && health.database !== 'OK' ? health.database : undefined}>
            <span>Tipo de almacenamiento:</span>
            <span style={{ color: health.storage === 'OK' ? 'var(--success)' : 'var(--danger)', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              {(() => {
                const isS3 = health.storage_mode ? String(health.storage_mode).toLowerCase() === 's3' : String(import.meta.env.VITE_STORAGE_MODE || '').toLowerCase() === 's3';
                return (
                  <span >
                    {isS3 ? 'S3' : 'Local'}
                  </span>
                );
              })()}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export default function SidebarLayout() {
  const [collapsed, setCollapsed] = useState(window.innerWidth <= 768);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (mobile) setCollapsed(true);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const [userRole, setUserRole] = useState('');
  const [userPermisos, setUserPermisos] = useState({});
  const [theme, setTheme] = useState(localStorage.getItem('catastro_theme_v2') || 'light');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('catastro_theme_v2', theme);
  }, [theme]);

  const { activeEmpresa, setGlobalEmpresa, activeProyecto, setGlobalProyecto } = useContext(AppContext);
  const [empresasList, setEmpresasList] = useState([]);
  const [proyectosList, setProyectosList] = useState([]);

  useEffect(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    fetch(`${API_URL}/api/empresas`, { headers: { 'Authorization': `Bearer ${token}` } })
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) {
          setEmpresasList(data);

          // Recuperar empresa previamente seleccionada y guardada en la sesión
          const savedEmpresaStr = localStorage.getItem('catastro_active_empresa');
          let targetEmpId = activeEmpresa?.id;
          if (!targetEmpId && savedEmpresaStr) {
            try { targetEmpId = JSON.parse(savedEmpresaStr)?.id; } catch (e) { }
          }

          if (targetEmpId) {
            const currentFresh = data.find(e => e.id === targetEmpId);
            if (currentFresh) {
              setGlobalEmpresa(currentFresh);
              return;
            }
          }
          if (data.length > 0) {
            setGlobalEmpresa(data[0]);
          }
        }
      })
      .catch(console.error);
  }, [userRole]);

  useEffect(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;

    fetch(`${API_URL}/api/proyectos`, { headers: { 'Authorization': `Bearer ${token}` } })
      .then(r => r.json())
      .then(data => {
        if (Array.isArray(data)) {
          const filtered = activeEmpresa
            ? data.filter(p => !p.empresas_ids || p.empresas_ids.length === 0 || p.empresas_ids.includes(activeEmpresa.id))
            : data;
          setProyectosList(filtered);

          // Recuperar proyecto previamente seleccionado y guardado en la sesión
          const savedProyectoStr = localStorage.getItem('catastro_active_proyecto');
          let targetProjId = activeProyecto?.id;
          if (!targetProjId && savedProyectoStr) {
            try { targetProjId = JSON.parse(savedProyectoStr)?.id; } catch (e) { }
          }

          if (targetProjId) {
            const matchedProj = filtered.find(p => p.id === targetProjId);
            if (matchedProj) {
              setGlobalProyecto(matchedProj);
              return;
            }
          }

          if (activeProyecto && !filtered.some(p => p.id === activeProyecto.id)) {
            setGlobalProyecto(null);
          }
        }
      })
      .catch(console.error);
  }, [activeEmpresa?.id]);

  // Protección de Rutas (Validar Token JWT)
  useEffect(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) {
      navigate('/');
      return;
    }

    const payload = safeDecodeJwt(token);
    if (!payload) {
      localStorage.removeItem('catastro_token');
      navigate('/');
      return;
    }

    setUserRole(payload.role || '');
    if (payload.permisos) {
      setUserPermisos(payload.permisos);
    }
    if (payload.exp && Date.now() >= payload.exp * 1000) {
      localStorage.removeItem('catastro_token');
      navigate('/');
    }
  }, [navigate]);

  // Sincronizar en tiempo real los permisos del usuario desde el backend
  const fetchUserPermissions = useCallback(() => {
    const token = localStorage.getItem('catastro_token');
    if (!token) return;
    fetch(`${API_URL}/api/users/me/`, {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.ok ? res.json() : null)
      .then(userData => {
        if (userData?.rol?.permisos) {
          setUserPermisos(userData.rol.permisos);
        }
      })
      .catch(err => console.error("Error fetching user profile permissions:", err));
  }, []);

  useEffect(() => {
    fetchUserPermissions();
    const handlePermUpdate = () => fetchUserPermissions();
    window.addEventListener('catastro_permissions_updated', handlePermUpdate);
    return () => window.removeEventListener('catastro_permissions_updated', handlePermUpdate);
  }, [fetchUserPermissions]);

  const toggleTheme = () => {
    setTheme(prev => prev === 'dark' ? 'light' : 'dark');
  };

  const handleLogout = async () => {
    // Limpia token, datos de usuario/empresa, caché de la API y (previa confirmación) predios offline
    await performLogout();
  };

  const hasAccess = (allowedRoles) => {
    if (!userRole) return false;
    // Convierte el rol del usuario a minúsculas y soporta alias admin / administrador
    const roleLower = userRole.toLowerCase();
    if (roleLower === 'superadmin' || roleLower === 'superadministrador') return true;
    if (allowedRoles.includes('admin') && roleLower === 'administrador') return true;
    return allowedRoles.includes(roleLower);
  };

  const hasPermission = (permissionKey) => {
    if (!userRole) return false;
    const roleLower = userRole.toLowerCase();
    if (roleLower === 'superadmin' || roleLower === 'superadministrador') return true;
    return checkPermiso(userPermisos, userRole, permissionKey);
  };

  return (
    <div>
      {/* Mobile Navbar */}
      {isMobile && (
        <div className="mobile-navbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '30px', height: '30px', background: 'var(--accent-color)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 'bold', flexShrink: 0 }}>
              C
            </div>
            <span className="title" style={{ fontSize: '15px', lineHeight: '1.2', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden', maxWidth: '220px' }}>Catastro Rural Cantón Urdaneta 2026</span>
          </div>
          <button
            onClick={() => setCollapsed(!collapsed)}
            style={{ background: 'none', border: 'none', color: 'var(--text-main)', cursor: 'pointer', display: 'flex', padding: '5px' }}
          >
            <Menu size={24} />
          </button>
        </div>
      )}

      <aside className={`global-sidebar ${collapsed ? 'collapsed' : ''}`}>
        <div className="sidebar-header" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            {!collapsed && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '30px', height: '30px', background: 'var(--accent-color)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white', fontWeight: 'bold', flexShrink: 0 }}>
                  C
                </div>
                <span className="title" style={{ fontSize: '15px', lineHeight: '1.2', whiteSpace: 'normal' }}>Catastro Rural Cantón Urdaneta 2026</span>
              </div>
            )}
            <button
              onClick={() => setCollapsed(!collapsed)}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex', padding: '5px' }}
            >
              <Menu size={20} />
            </button>
          </div>

          {!collapsed && (
            <div style={{ marginTop: '15px', padding: '12px', background: 'var(--bg-lighter)', borderRadius: '8px', border: '1px solid var(--card-border)', boxShadow: '0 2px 6px rgba(0,0,0,0.03)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={{ fontSize: '0.7rem', textTransform: 'uppercase', color: 'var(--text-muted)', fontWeight: 'bold', letterSpacing: '0.5px' }}>Contexto Global</span>
                <span style={{ fontSize: '0.65rem', padding: '2px 6px', borderRadius: '10px', backgroundColor: 'rgba(59, 130, 246, 0.15)', color: 'var(--accent-color)', fontWeight: 'bold', textTransform: 'capitalize' }}>
                  {['superadmin', 'superadministrador'].includes(userRole?.toLowerCase()) ? 'Superadmin' : (userRole || 'Usuario')}
                </span>
              </div>

              {['superadmin', 'superadministrador'].includes(userRole?.toLowerCase()) ? (
                <>
                  <select
                    style={{ width: '100%', padding: '6px 8px', fontSize: '0.85rem', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'var(--bg-panel)', color: 'var(--text-main)', marginBottom: '8px', fontWeight: '500' }}
                    value={activeEmpresa?.id || ''}
                    onChange={(e) => {
                      const emp = empresasList.find(x => x.id === parseInt(e.target.value));
                      setGlobalEmpresa(emp || null);
                      setGlobalProyecto(null);
                    }}
                  >
                    <option value="">Todas las Empresas</option>
                    {empresasList.map(emp => (
                      <option key={emp.id} value={emp.id}>{emp.nombre}</option>
                    ))}
                  </select>

                  {activeEmpresa && (
                    <select
                      style={{ width: '100%', padding: '6px 8px', fontSize: '0.85rem', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'var(--bg-panel)', color: 'var(--text-main)', fontWeight: '500' }}
                      value={activeProyecto?.id || ''}
                      onChange={(e) => {
                        const proj = proyectosList.find(x => x.id === parseInt(e.target.value));
                        setGlobalProyecto(proj || null);
                      }}
                    >
                      <option value="">Todos los Proyectos</option>
                      {proyectosList.filter(proj => !activeEmpresa || proj.empresas_ids?.includes(activeEmpresa.id)).map(proj => (
                        <option key={proj.id} value={proj.id}>{proj.nombre}</option>
                      ))}
                    </select>
                  )}
                </>
              ) : (
                <>
                  <div style={{ padding: '6px 10px', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-main)', background: 'var(--bg-panel)', borderRadius: '6px', border: '1px solid var(--card-border)', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Building2 size={14} color="var(--accent-color)" />
                    <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {activeEmpresa ? activeEmpresa.nombre : 'Empresa Asignada'}
                    </span>
                  </div>

                  {proyectosList.length > 0 && (
                    <select
                      style={{ width: '100%', padding: '6px 8px', fontSize: '0.85rem', borderRadius: '6px', border: '1px solid var(--card-border)', background: 'var(--bg-panel)', color: 'var(--text-main)', fontWeight: '500' }}
                      value={activeProyecto?.id || ''}
                      onChange={(e) => {
                        const proj = proyectosList.find(x => x.id === parseInt(e.target.value));
                        setGlobalProyecto(proj || null);
                      }}
                    >
                      <option value="">Todos los Proyectos</option>
                      {proyectosList.filter(proj => !activeEmpresa || proj.empresas_ids?.includes(activeEmpresa.id)).map(proj => (
                        <option key={proj.id} value={proj.id}>{proj.nombre}</option>
                      ))}
                    </select>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <nav className="sidebar-nav">
          <NavLink to="/geoportal" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Map size={20} />
            <span>Geoportal</span>
          </NavLink>

          <NavLink to="/dashboard" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <BarChart2 size={20} />
            <span>Dashboard</span>
          </NavLink>

          <NavLink to="/predios" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item ${isActive || location.pathname === '/reporteria' ? 'active' : ''}`}>
            <Layers size={20} />
            <span>Predios</span>
          </NavLink>

          {hasPermission('cartas_topograficas') && (
            <NavLink to="/cartas-topograficas" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <FileSpreadsheet size={20} />
              <span>Cartas Topográficas</span>
            </NavLink>
          )}

          {hasAccess(['admin']) && (
            <NavLink to="/usuarios" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Users size={20} />
              <span>Usuarios</span>
            </NavLink>
          )}

          {hasAccess(['admin']) && (
            <div className="nav-group" style={{ marginTop: '15px' }}>
              <div className="nav-item" style={{ color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'default' }}>
                <span>Localización</span>
              </div>
              <NavLink to="/localizacion/dpa" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item sub-item ${isActive ? 'active' : ''}`} style={{ paddingLeft: '35px' }}>
                <Map size={18} />
                <span>Gestión DPA</span>
              </NavLink>

              <div className="nav-item" style={{ color: 'var(--text-muted)', fontSize: '0.8rem', textTransform: 'uppercase', cursor: 'default', marginTop: '10px' }}>
                <span>Sistema</span>
              </div>
              <NavLink to="/sistema/parametros" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item sub-item ${isActive ? 'active' : ''}`} style={{ paddingLeft: '35px' }}>
                <Settings size={18} />
                <span>Parámetros Generales</span>
              </NavLink>
              <NavLink to="/sistema/logs" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item sub-item ${isActive ? 'active' : ''}`} style={{ paddingLeft: '35px' }}>
                <Shield size={18} />
                <span>Logs y Auditoría</span>
              </NavLink>
              {['superadmin', 'superadministrador'].includes(userRole?.toLowerCase()) && (
                <NavLink to="/empresas" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item sub-item ${isActive ? 'active' : ''}`} style={{ paddingLeft: '35px' }}>
                  <Building2 size={18} />
                  <span>Gestión de Empresas</span>
                </NavLink>
              )}
              {['superadmin', 'superadministrador', 'admin', 'administrador'].includes(userRole?.toLowerCase()) && (
                <NavLink to="/proyectos" onClick={() => isMobile && setCollapsed(true)} className={({ isActive }) => `nav-item sub-item ${isActive ? 'active' : ''}`} style={{ paddingLeft: '35px' }}>
                  <FolderGit2 size={18} />
                  <span>Gestión de Proyectos</span>
                </NavLink>
              )}
            </div>
          )}
        </nav>

        <div className="sidebar-footer">
          <button
            onClick={toggleTheme}
            className="nav-item"
            style={{ background: 'none', border: 'none', width: '100%', cursor: 'pointer', justifyContent: 'flex-start' }}
          >
            {theme === 'dark' ? <Sun size={20} /> : <Moon size={20} />}
            <span>Tema {theme === 'dark' ? 'Claro' : 'Oscuro'}</span>
          </button>

          <div style={{ marginTop: '15px', paddingTop: '15px', borderTop: '1px solid var(--sidebar-border)' }}>
            <button
              onClick={handleLogout}
              className="nav-item"
              style={{ background: 'none', border: 'none', width: '100%', cursor: 'pointer', color: 'var(--danger)', justifyContent: 'flex-start' }}
            >
              <LogOut size={20} />
              <span>Cerrar Sesión</span>
            </button>
          </div>
          <SystemHealthIndicator collapsed={collapsed} />
        </div>
      </aside>

      <main className={`main-content ${collapsed ? 'collapsed' : ''} ${location.pathname.startsWith('/geoportal') ? 'no-scroll' : ''}`}>
        <SandboxBanner />
        <Outlet />
      </main>
    </div>
  );
}
