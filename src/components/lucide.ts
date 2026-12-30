import {
  AlertTriangle, Ambulance, BookOpen, Building2, Calendar, Camera, Car, ClipboardCheck,
  ClipboardList, Coffee, Cross, Download, FileSpreadsheet, FileText, Fuel, Globe, Heart, Image as
  ImageIcon, Info, Key, LifeBuoy, Link as LinkIcon, Mail, MapPin, Navigation, Phone, Settings,
  ShieldCheck, Stethoscope, Truck, Users, Utensils, Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

/**
 * The built-in icons, keyed by the name stored in the database. Imported one by
 * one so the browser does not have to load the whole icon library. An entry
 * added to ICON_TEMPLATES must be added here as well.
 */
const ICONS: Record<string, LucideIcon> = {
  AlertTriangle, Ambulance, BookOpen, Building2, Calendar, Camera, Car, ClipboardCheck,
  ClipboardList, Coffee, Cross, Download, FileSpreadsheet, FileText, Fuel, Globe, Heart, Image:
  ImageIcon, Info, Key, LifeBuoy, Link: LinkIcon, Mail, MapPin, Navigation, Phone, Settings,
  ShieldCheck, Stethoscope, Truck, Users, Utensils, Wrench,
};

export function lucideIcon(name: string): LucideIcon {
  return ICONS[name] ?? LinkIcon;
}
