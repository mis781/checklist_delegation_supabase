/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import MagicToast from '../systems/checklist/components/MagicToast';

const MagicToastContext = createContext();

export const useMagicToast = () => {
    const context = useContext(MagicToastContext);
    if (!context) {
        throw new Error('useMagicToast must be used within a MagicToastProvider');
    }
    return context;
};

export const MagicToastProvider = ({ children }) => {
    const [toasts, setToasts] = useState([]);

    const showToast = useCallback((message, type = 'success', duration = 5000) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setToasts(prev => [...prev, { id, message, type, duration }]);
    }, []);

    const removeToast = useCallback((id) => {
        setToasts(prev => prev.filter(toast => toast.id !== id));
    }, []);

    React.useEffect(() => {
        const handleWhatsAppToast = (e) => {
            showToast(e.detail.message, e.detail.type);
        };
        window.addEventListener("SHOW_WHATSAPP_TOAST", handleWhatsAppToast);
        return () => window.removeEventListener("SHOW_WHATSAPP_TOAST", handleWhatsAppToast);
    }, [showToast]);

    const contextValue = useMemo(() => ({ showToast }), [showToast]);

    return (
        <MagicToastContext.Provider value={contextValue}>
            {children}
            <div className="fixed top-6 right-6 z-[9999] flex flex-col gap-4 pointer-events-none">
                {toasts.map(toast => (
                    <MagicToast
                        key={toast.id}
                        {...toast}
                        onClose={() => removeToast(toast.id)}
                    />
                ))}
            </div>
        </MagicToastContext.Provider>
    );
};
