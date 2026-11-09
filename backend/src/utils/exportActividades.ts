import ExcelJS from 'exceljs';
import fs from 'fs';
import path from 'path';
import { getActividads } from '../repositories/actividadesRepository';
import { getReunions } from '../repositories/reunionesRepository';
import { getUsuariosService } from '../services/usuariosServices';
import { getClientesService } from '../services/clientesServices';

const ZONA_HORARIA = 'America/Caracas';

const fmtFecha = new Intl.DateTimeFormat('es-VE', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: ZONA_HORARIA,
});
const fmtHora = new Intl.DateTimeFormat('es-VE', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
  timeZone: ZONA_HORARIA,
});
const fmtMes = new Intl.DateTimeFormat('es-VE', {
  month: 'long',
  timeZone: ZONA_HORARIA,
});
const fmtAnio = new Intl.DateTimeFormat('es-VE', {
  year: 'numeric',
  timeZone: ZONA_HORARIA,
});

type FilaDatos = {
  cliente: string;
  titulo: string;
  descripcion: string;
  fecha: string;
  hora: string;
  mes: string;
  anio: string;
  tipo_actividad: string;
  estado: string;
  vendedor: string;
  ubicacion: string;
  tipo_reunion: string;
  estado_reunion: string;
  enlace_reunion: string;
  fecha_fin: string;
  fecha_creacion: string;
  fecha_actualizacion: string;
};

type FilaExport = {
  fechaOrden: number;
  datos: FilaDatos;
};

const parseFecha = (valor: Date | string | null | undefined): Date | null => {
  if (!valor) return null;
  const fecha = valor instanceof Date ? valor : new Date(valor);
  return isNaN(fecha.getTime()) ? null : fecha;
};

const formatearFecha = (fecha: Date | null): string =>
  fecha ? fmtFecha.format(fecha) : '';

const formatearHora = (fecha: Date | null): string =>
  fecha ? fmtHora.format(fecha) : '';

const formatearMes = (fecha: Date | null): string =>
  fecha ? fmtMes.format(fecha) : '';

const formatearAnio = (fecha: Date | null): string =>
  fecha ? fmtAnio.format(fecha) : '';

const formatearFechaHora = (fecha: Date | null): string =>
  fecha ? `${fmtFecha.format(fecha)} ${fmtHora.format(fecha)}` : '';

const estadoDesdeReunion = (estado?: string): string => {
  switch (estado) {
    case 'completada':
      return 'Completado';
    case 'cancelada':
      return 'Cancelado';
    default:
      return 'Pendiente';
  }
};

async function exportActividadesToExcel() {
  const queryActividades = await getActividads();
  const queryReuniones = await getReunions();
  const queryUsuarios = await getUsuariosService();
  const queryClientes = await getClientesService();

  const usuarios = queryUsuarios || [];
  if (usuarios.length === 0) {
    throw new Error('No hay usuarios para exportar');
  }
  const clientes = queryClientes || [];
  if (clientes.length === 0) {
    throw new Error('No hay clientes para exportar');
  }

  const actividades = Array.isArray(queryActividades) ? queryActividades : [];
  const reuniones = Array.isArray(queryReuniones) ? queryReuniones : [];

  const reunionPorId = new Map(reuniones.map((reunion) => [reunion.id, reunion]));
  const reunionesVinculadas = new Set<string>();
  const filas: FilaExport[] = [];

  const nombreCliente = (clienteId: string): string =>
    clientes.find((cliente) => cliente.id === clienteId)?.empresa ?? 'N/A';

  const nombreVendedor = (vendedorId: string): string => {
    const vendedor = usuarios.find((usuario) => usuario.id === vendedorId);
    return vendedor ? `${vendedor.nombre} ${vendedor.apellido}` : 'N/A';
  };

  // Una reunión crea automáticamente una actividad tipo "reunion" enlazada por
  // id_tipo_actividad. Se enriquece esa actividad con los datos de la reunión
  // para no duplicar filas.
  actividades.forEach((actividad) => {
    const reunion = actividad.id_tipo_actividad
      ? reunionPorId.get(actividad.id_tipo_actividad)
      : undefined;

    if (reunion) {
      reunionesVinculadas.add(reunion.id);
    }

    const fechaBase = parseFecha(reunion?.fecha_inicio ?? actividad.fecha);

    filas.push({
      fechaOrden: fechaBase ? fechaBase.getTime() : 0,
      datos: {
        cliente: nombreCliente(actividad.cliente_id),
        titulo: actividad.titulo || '',
        descripcion: actividad.descripcion || '',
        fecha: formatearFecha(fechaBase),
        hora: formatearHora(fechaBase),
        mes: formatearMes(fechaBase),
        anio: formatearAnio(fechaBase),
        tipo_actividad: actividad.tipo,
        estado: actividad.completado ? 'Completado' : 'Pendiente',
        vendedor: nombreVendedor(actividad.vendedor_id),
        ubicacion: reunion?.ubicacion ?? '',
        tipo_reunion: reunion?.tipo ?? '',
        estado_reunion: reunion?.estado ?? '',
        enlace_reunion: reunion?.enlace_reunion ?? '',
        fecha_fin: formatearFechaHora(
          parseFecha(reunion?.fecha_fin ?? actividad.fecha_vencimiento),
        ),
        fecha_creacion: formatearFechaHora(parseFecha(actividad.fecha_creacion)),
        fecha_actualizacion: formatearFechaHora(
          parseFecha(actividad.fecha_actualizacion),
        ),
      },
    });
  });

  // Reuniones históricas que no tengan una actividad vinculada también se
  // incluyen para que ninguna quede fuera del descargable.
  reuniones.forEach((reunion) => {
    if (reunionesVinculadas.has(reunion.id)) return;

    const fechaBase = parseFecha(reunion.fecha_inicio);

    filas.push({
      fechaOrden: fechaBase ? fechaBase.getTime() : 0,
      datos: {
        cliente: nombreCliente(reunion.cliente_id),
        titulo: reunion.titulo || '',
        descripcion: reunion.descripcion || '',
        fecha: formatearFecha(fechaBase),
        hora: formatearHora(fechaBase),
        mes: formatearMes(fechaBase),
        anio: formatearAnio(fechaBase),
        tipo_actividad: 'reunion',
        estado: estadoDesdeReunion(reunion.estado),
        vendedor: nombreVendedor(reunion.vendedor_id),
        ubicacion: reunion.ubicacion || '',
        tipo_reunion: reunion.tipo,
        estado_reunion: reunion.estado,
        enlace_reunion: reunion.enlace_reunion ?? '',
        fecha_fin: formatearFechaHora(parseFecha(reunion.fecha_fin)),
        fecha_creacion: formatearFechaHora(parseFecha(reunion.fecha_creacion)),
        fecha_actualizacion: formatearFechaHora(
          parseFecha(reunion.fecha_actualizacion),
        ),
      },
    });
  });

  if (filas.length === 0) {
    throw new Error('No hay actividades para exportar');
  }

  filas.sort((a, b) => b.fechaOrden - a.fechaOrden);

  // Crear el libro y hoja de Excel
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Actividades');

  // Definir columnas con encabezados claros
  sheet.columns = [
    { header: 'Cliente', key: 'cliente', width: 40 },
    { header: 'Título', key: 'titulo', width: 35 },
    { header: 'Descripción', key: 'descripcion', width: 80 },
    { header: 'Fecha', key: 'fecha', width: 14 },
    { header: 'Hora', key: 'hora', width: 14 },
    { header: 'Mes', key: 'mes', width: 14 },
    { header: 'Año', key: 'anio', width: 10 },
    { header: 'Tipo de Actividad', key: 'tipo_actividad', width: 18 },
    { header: 'Estado', key: 'estado', width: 15 },
    { header: 'Vendedor', key: 'vendedor', width: 30 },
    { header: 'Ubicación', key: 'ubicacion', width: 30 },
    { header: 'Tipo de Reunión', key: 'tipo_reunion', width: 18 },
    { header: 'Estado de Reunión', key: 'estado_reunion', width: 18 },
    { header: 'Enlace de Reunión', key: 'enlace_reunion', width: 40 },
    { header: 'Fecha Fin', key: 'fecha_fin', width: 22 },
    { header: 'Creado En', key: 'fecha_creacion', width: 22 },
    { header: 'Actualizado En', key: 'fecha_actualizacion', width: 22 },
  ];

  filas.forEach((fila) => sheet.addRow(fila.datos));

  sheet.getRow(1).font = { bold: true };

  // Filtros automáticos para poder filtrar por Mes/Año en Excel
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columnCount },
  };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  // Guardar el archivo en una ruta temporal
  const tempDir = path.join(__dirname, '../../temp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  const filePath = path.join(tempDir, 'actividades.xlsx');
  await workbook.xlsx.writeFile(filePath);

  return filePath;
}

export default exportActividadesToExcel;
