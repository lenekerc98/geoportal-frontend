import React from 'react';
import { Loader2, X } from 'lucide-react';

/** Seguimiento de tareas GDAL en segundo plano (ortofotos/rásteres en proceso). */
export default function GdalTaskTracker({ tasks, setTasks, isSidebarOpen }) {
  return (
    <div style={{ position: 'absolute', top: '20px', right: isSidebarOpen ? '340px' : '20px', display: 'flex', flexDirection: 'column', gap: '10px', zIndex: 1000, pointerEvents: 'none', transition: 'right 0.3s ease' }}>
      {tasks.map(task => (
        <div key={task.id} className={`gdal-progress-tracker ${task.minimized ? 'minimized' : ''}`} style={{ position: 'relative', bottom: 'auto', right: 'auto', width: task.minimized ? 'auto' : '320px', pointerEvents: 'auto' }}>
          <div className="tracker-header">
            <span className="tracker-title">
              <Loader2 size={16} className={task.status === 'procesando' ? 'spin' : ''} />
              <span style={{ maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={task.filename}>
                {task.status === 'procesando' ? `Procesando: ${task.filename}` :
                  task.status === 'completado' ? `¡Lista: ${task.filename}!` : `Error: ${task.filename}`}
              </span>
            </span>
            <div style={{ display: 'flex', gap: '5px' }}>
              <button
                className="tracker-minimize"
                onClick={() => setTasks(prev => prev.map(t => t.id === task.id ? { ...t, minimized: !t.minimized } : t))}
              >
                {task.minimized ? '+' : '-'}
              </button>
              <button className="tracker-close" onClick={() => setTasks(prev => prev.filter(t => t.id !== task.id))}>
                <X size={16} />
              </button>
            </div>
          </div>

          {!task.minimized && (
            <div className="tracker-body">
              <div className="progress-bar-bg">
                <div
                  className={`progress-bar-fill ${task.status}`}
                  style={{ width: `${Math.max(0, task.progress)}%` }}
                ></div>
              </div>
              <div className="tracker-details">
                <span>{task.status === 'error' ? 'Fallo' : `${task.progress}% Completado`}</span>
                <span>GDAL Engine</span>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
