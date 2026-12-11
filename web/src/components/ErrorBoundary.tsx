import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** Страховка от «белого экрана»: показывает сообщение и кнопку возврата вместо падения всего приложения. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('[archy] Ошибка интерфейса:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="page">
          <div className="alert error" style={{ marginBottom: 14 }}>
            Раздел не удалось отобразить: {this.state.error.message}
          </div>
          <button
            className="primary"
            onClick={() => {
              this.setState({ error: null });
              window.location.reload();
            }}
          >
            Перезагрузить страницу
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
