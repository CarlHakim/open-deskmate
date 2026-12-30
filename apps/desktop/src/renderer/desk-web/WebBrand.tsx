import appIcon from '../../../resources/icon.png';
import './web-brand.css';

export function WebBrand() {
  return (
    <span className="od-web-brand">
      <img src={appIcon} alt="OpenDeskMate" width={32} height={32} draggable={false} />
      <span aria-hidden="true">
        <span>Open</span>DeskMate
      </span>
    </span>
  );
}
