import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, BookOpen, CalendarPlus, Check, ChevronLeft, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { useChurchStoreRefresh } from '@/hooks/useChurchStoreRefresh';
import { DepartmentService, DiscipleshipService } from '@/services/churchService';
import { DepartmentCode, UserRole } from '@/shared/enums';
import { Badge, Card, EmptyState, PageHeader, Stats, Tile } from '@/components/ui/kit';
import { MobileSheet, TextInput } from '@/components/ui/FormControls';
import { formatDate } from '@/shared/formatters';

/** Sessions ↔ Classes switch on the Check-In tab (Head of Discipleship). */
export const SessionsSwitch: React.FC<{ active: 'sessions' | 'classes' }> = ({ active }) => {
  const navigate = useNavigate();
  const { activeTenantId } = useAuth();
  const n = DiscipleshipService.getCourses(activeTenantId).length;
  const opt = (k: 'sessions' | 'classes', label: string, count: number | null, to: string) => (
    <button
      key={k}
      type="button"
      role="tab"
      aria-selected={active === k}
      onClick={() => navigate(to)}
      className={`flex-1 h-10 rounded-[11px] flex items-center justify-center gap-1.5 text-sm font-semibold ${
        active === k ? 'bg-white shadow-[0_1px_3px_rgba(15,36,24,0.12)] text-church-text' : 'text-church-muted'
      }`}
    >
      {label}
      {count !== null && (
        <span className={`min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-bold leading-5 text-center ${active === k ? 'bg-church-lime text-church-forest' : 'bg-[#E2E5DF] text-church-forest'}`}>{count}</span>
      )}
    </button>
  );
  return (
    <div role="tablist" className="flex gap-1 p-1 rounded-[14px] bg-[#E8EAE4] max-w-[420px]">
      {opt('sessions', 'Sessions', null, '/discipleship/classes')}
      {opt('classes', 'Classes', n, '/discipleship/courses')}
    </div>
  );
};

const useDisc = () => {
  useChurchStoreRefresh();
  const { user, activeTenantId } = useAuth();
  const dept = DepartmentService.getDepartmentByCode(activeTenantId, DepartmentCode.DISCIPLESHIP);
  return { user, tenantId: activeTenantId, dept, isHod: user?.role !== UserRole.DISCIPLESHIP_MEMBER };
};

export const NewCourseSheet: React.FC<{ open: boolean; onClose: () => void; onCreated?: (id: string) => void }> = ({ open, onClose, onCreated }) => {
  const { user, tenantId, dept } = useDisc();
  const [name, setName] = useState('');
  const [audience, setAudience] = useState('');
  const [lessons, setLessons] = useState<string[]>(['', '', '']);
  const [error, setError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !dept) return;
    try {
      const c = DiscipleshipService.createCourse({ tenantId, departmentId: dept.id, name, audience, lessons, createdBy: user.id });
      setName('');
      setAudience('');
      setLessons(['', '', '']);
      setError('');
      onClose();
      onCreated?.(c.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the class');
    }
  };
  return (
    <MobileSheet open={open} onClose={onClose} title="New class" subtitle="A class is a set of lessons people complete in order.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <TextInput label="Class name" value={name} onChange={setName} placeholder="e.g. Foundations" required />
        <TextInput label="Who it’s for" value={audience} onChange={setAudience} placeholder="e.g. New believers" />
        <div className="flex flex-col gap-2">
          <span className="oc-label">Lessons</span>
          {lessons.map((l, i) => (
            <div key={i} className="flex items-center gap-2.5">
              <span className="w-7 font-display text-sm font-bold text-church-muted">{i + 1}</span>
              <input
                value={l}
                onChange={(e) => setLessons(lessons.map((x, j) => (j === i ? e.target.value : x)))}
                placeholder={`Lesson ${i + 1} title`}
                aria-label={`Lesson ${i + 1}`}
                className="oc-field flex-1"
              />
              {lessons.length > 1 && (
                <button type="button" aria-label={`Remove lesson ${i + 1}`} onClick={() => setLessons(lessons.filter((_, j) => j !== i))} className="w-9 h-9 rounded-xl flex items-center justify-center text-church-muted">
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
          <button type="button" onClick={() => setLessons([...lessons, ''])} className="self-start flex items-center gap-2 pl-[38px] pt-1 text-sm font-semibold">
            <Plus className="w-4 h-4" /> Add a lesson
          </button>
        </div>
        <div className="flex items-start gap-3 px-3.5 py-3 rounded-2xl bg-[#F6F7F3] text-sm leading-[1.45] text-[#3E4741]">
          <Check className="w-5 h-5 text-church-emerald shrink-0 mt-0.5" />
          Someone completes the class when they’ve attended every lesson.
        </div>
        {error && (
          <p role="alert" className="m-0 px-3.5 py-2.5 rounded-xl bg-church-negSoft text-sm text-[#8F1D14]">
            {error}
          </p>
        )}
        <button type="submit" className="oc-btn-primary w-full">
          <Plus className="w-5 h-5" /> Create class
        </button>
      </form>
    </MobileSheet>
  );
};

export const CoursesView: React.FC = () => {
  const { tenantId } = useDisc();
  const navigate = useNavigate();
  const [newOpen, setNewOpen] = useState(false);
  const courses = DiscipleshipService.getCourses(tenantId);
  const progress = DiscipleshipService.courseProgress(tenantId);
  const completedCount = (id: string) => [...progress.values()].filter((p) => p.completedCourses.has(id)).length;
  return (
    <>
      <PageHeader
        title="Classes & lessons"
        subtitle="Build each class from its lessons. Every session you run is one lesson of a class."
        actions={
          <button type="button" onClick={() => setNewOpen(true)} className="oc-btn-dark">
            <Plus className="w-[18px] h-[18px] text-church-lime" /> New class
          </button>
        }
      />
      <SessionsSwitch active="classes" />
      {courses.length === 0 ? (
        <EmptyState icon={BookOpen} title="No classes yet" sub="Create a class like Foundations and list its lessons. Then schedule sessions for each lesson." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-3 md:gap-4 items-start">
          {courses.map((c) => {
            const n = DiscipleshipService.getLessons(c.id).length;
            const done = completedCount(c.id);
            return (
              <button key={c.id} type="button" onClick={() => navigate(`/discipleship/courses/${c.id}`)} className="oc-press flex flex-col gap-3 p-4 rounded-[20px] bg-white text-left">
                <span className="flex items-center gap-3">
                  <Tile icon={BookOpen} tone="violet" />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="font-display text-[17px] font-semibold truncate">{c.name}</span>
                    <span className="oc-sub truncate">
                      {c.audience ? `${c.audience} · ` : ''}
                      {n} lesson{n === 1 ? '' : 's'}
                    </span>
                  </span>
                  <ChevronRight className="w-[18px] h-[18px] text-church-muted" />
                </span>
                <span className="flex gap-2">
                  <Badge kind="neutral">{`${n} lessons`}</Badge>
                  <Badge kind={done ? 'ok' : 'neutral'}>{`${done} completed`}</Badge>
                </span>
              </button>
            );
          })}
        </div>
      )}
      <button
        type="button"
        onClick={() => setNewOpen(true)}
        className="oc-press h-14 rounded-[18px] border-[1.5px] border-dashed border-church-border text-[15px] font-semibold text-church-text flex items-center justify-center gap-2"
      >
        <Plus className="w-[18px] h-[18px]" /> Create a class
      </button>
      <NewCourseSheet open={newOpen} onClose={() => setNewOpen(false)} onCreated={(id) => navigate(`/discipleship/courses/${id}`)} />
    </>
  );
};

export const CourseView: React.FC<{ onSchedule: (courseId: string, lessonId: string | null) => void }> = ({ onSchedule }) => {
  const { tenantId } = useDisc();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const course = DiscipleshipService.getCourses(tenantId).find((c) => c.id === id);
  const lessons = course ? DiscipleshipService.getLessons(course.id) : [];
  const sessions = DiscipleshipService.getClasses(tenantId).filter((c) => c.courseId === id);
  const att = DiscipleshipService.getAttendance(tenantId).filter((a) => !a.isTeam);
  const progress = DiscipleshipService.courseProgress(tenantId);
  const completed = [...progress.values()].filter((p) => p.completedCourses.has(id)).length;
  const attending = [...progress.values()].filter((p) => p.attendedCourses.has(id) && !p.completedCourses.has(id)).length;
  const [newLesson, setNewLesson] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [rename, setRename] = useState(false);
  const [name, setName] = useState(course?.name ?? '');
  const [audience, setAudience] = useState(course?.audience ?? '');
  const today = new Date().toISOString().slice(0, 10);

  if (!course) {
    return <EmptyState icon={BookOpen} title="Class not found" action={<button type="button" className="oc-btn-primary" onClick={() => navigate('/discipleship/courses')}>All classes</button>} />;
  }
  const lastRun = (lessonId: string) => sessions.filter((s) => s.lessonId === lessonId).sort((a, b) => b.classDate.localeCompare(a.classDate))[0];
  const nextLesson = lessons.find((l) => !lastRun(l.id)) ?? lessons[0] ?? null;

  return (
    <>
      <div className="flex items-center gap-2.5">
        <button type="button" onClick={() => navigate('/discipleship/courses')} aria-label="Back to classes" className="oc-press w-11 h-11 rounded-2xl bg-white flex items-center justify-center">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className="flex-1 oc-sub text-sm">Classes</span>
        <button type="button" onClick={() => setRename(true)} aria-label="Edit class" className="oc-press w-11 h-11 rounded-2xl bg-white flex items-center justify-center">
          <Pencil className="w-[18px] h-[18px]" />
        </button>
      </div>
      <PageHeader title={course.name} subtitle={`${course.audience ? `${course.audience}. ` : ''}Finish all ${lessons.length} lessons to complete the class.`} />
      <Card>
        <Stats
          items={[
            { label: 'Lessons', value: lessons.length },
            { label: 'Attending', value: attending },
            { label: 'Completed', value: completed, color: '#116B43' },
          ]}
        />
      </Card>
      <Card className="!gap-0">
        <div className="flex justify-between items-baseline pb-2">
          <span className="oc-h2">Lessons</span>
          <button type="button" onClick={() => setAdding(true)} className="text-sm font-semibold underline">
            + Add lesson
          </button>
        </div>
        {lessons.map((l, i) => {
          const run = lastRun(l.id);
          const present = run ? att.filter((a) => a.classId === run.id).length : 0;
          return (
            <div key={l.id} className="flex items-center gap-3 py-3 border-t border-church-line">
              <span className={`w-8 h-8 rounded-[10px] shrink-0 flex items-center justify-center font-display text-sm font-bold ${run && run.classDate <= today ? 'bg-[#F1F9E6] text-[#2F5D10]' : 'bg-[#F2F3EF]'}`}>{i + 1}</span>
              {editing === l.id ? (
                <form
                  className="flex-1 flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    DiscipleshipService.renameLesson(l.id, editTitle);
                    setEditing(null);
                  }}
                >
                  <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} aria-label="Lesson title" className="oc-field flex-1 !h-10" autoFocus />
                  <button type="submit" className="oc-btn-primary !h-10 !px-3" aria-label="Save">
                    <Check className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <button type="button" className="flex-1 min-w-0 flex flex-col text-left" onClick={() => { setEditing(l.id); setEditTitle(l.title); }}>
                  <span className="text-[15px] font-semibold truncate">{l.title}</span>
                  <span className="oc-sub truncate">
                    {run ? `${run.classDate === today ? 'Today' : run.classDate > today ? 'Next' : 'Last run'} ${formatDate(run.classDate)}${run.classDate <= today ? ` · ${present} present` : ''}` : 'Not run yet'}
                  </span>
                </button>
              )}
              <span className="flex items-center shrink-0">
                <button type="button" disabled={i === 0} onClick={() => DiscipleshipService.moveLesson(l.id, -1)} aria-label="Move up" className="w-8 h-8 flex items-center justify-center text-church-muted disabled:opacity-30">
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button type="button" disabled={i === lessons.length - 1} onClick={() => DiscipleshipService.moveLesson(l.id, 1)} aria-label="Move down" className="w-8 h-8 flex items-center justify-center text-church-muted disabled:opacity-30">
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Remove “${l.title}” from ${course.name}?`)) DiscipleshipService.removeLesson(l.id);
                  }}
                  aria-label="Remove lesson"
                  className="w-8 h-8 flex items-center justify-center text-church-muted"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </span>
            </div>
          );
        })}
        {adding && (
          <form
            className="flex gap-2 pt-3 border-t border-church-line"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newLesson.trim()) return;
              DiscipleshipService.addLesson(course.id, newLesson);
              setNewLesson('');
              setAdding(false);
            }}
          >
            <input value={newLesson} onChange={(e) => setNewLesson(e.target.value)} placeholder={`Lesson ${lessons.length + 1} title`} aria-label="New lesson" className="oc-field flex-1" autoFocus />
            <button type="submit" className="oc-btn-primary !px-4">
              Add
            </button>
          </form>
        )}
      </Card>
      <button type="button" onClick={() => onSchedule(course.id, nextLesson?.id ?? null)} className="oc-btn-primary w-full lg:w-auto lg:self-start !h-14 !text-base">
        <CalendarPlus className="w-5 h-5" /> Schedule a session
      </button>
      <MobileSheet open={rename} onClose={() => setRename(false)} title="Edit class" subtitle={course.name}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            DiscipleshipService.updateCourse(course.id, { name, audience });
            setRename(false);
          }}
        >
          <TextInput label="Class name" value={name} onChange={setName} required />
          <TextInput label="Who it’s for" value={audience} onChange={setAudience} />
          <button type="submit" className="oc-btn-primary w-full">
            Save
          </button>
          <button
            type="button"
            className="oc-btn w-full border-[1.5px] border-[#F4C7C3] text-church-neg bg-white"
            onClick={() => {
              if (window.confirm(`Delete ${course.name}? Its sessions and attendance stay, but they won’t belong to a class any more.`)) {
                DiscipleshipService.deleteCourse(course.id);
                navigate('/discipleship/courses');
              }
            }}
          >
            <Trash2 className="w-4 h-4" /> Delete class
          </button>
        </form>
      </MobileSheet>
    </>
  );
};
