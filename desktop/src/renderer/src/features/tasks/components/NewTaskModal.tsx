import { useState, type SubmitEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { Modal, ModalBody, ModalFooter, ModalHeader, useModalClose } from '@/components/base/modal/modal';
import { Radio, RadioGroup } from '@/components/base/radio/radio';
import { Textarea } from '@/components/base/textarea/textarea';
import { PRIORITY_META } from '../columns';
import { TASK_PRIORITIES, type NewTaskInput, type TaskPriority, type TaskStatus } from '../types';

const FORM_ID = 'new-task-form';

interface NewTaskModalProps {
  /** The column the task is added to; the modal is open while this is set. */
  readonly status: TaskStatus | null;
  readonly onClose: () => void;
  readonly onCreate: (input: NewTaskInput) => void;
}

export function NewTaskModal({ status, onClose, onCreate }: NewTaskModalProps) {
  return (
    <Modal
      isOpen={status !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {status !== null && <NewTaskForm status={status} onCreate={onCreate} />}
    </Modal>
  );
}

function isTaskPriority(value: string): value is TaskPriority {
  return TASK_PRIORITIES.some((priority) => priority === value);
}

/** Mounted only while the modal is open, so every open starts with a blank form. */
function NewTaskForm({ status, onCreate }: { readonly status: TaskStatus; readonly onCreate: (input: NewTaskInput) => void }) {
  const close = useModalClose();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [dueDate, setDueDate] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = title.trim();

    if (trimmed === '') {
      setTitleError('Enter a title');

      return;
    }

    onCreate({
      title: trimmed,
      description: description.trim(),
      status,
      priority,
      dueDate: dueDate === '' ? null : dueDate,
    });
    close();
  };

  return (
    <>
      <ModalHeader title="New task" />
      <ModalBody>
        <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <Input
            label="Title"
            placeholder="Task title"
            value={title}
            onChange={(value) => {
              setTitle(value);
              setTitleError(null);
            }}
            isInvalid={titleError !== null}
            errorMessage={titleError}
            autoFocus
          />
          <Textarea label="Description" placeholder="Optional" value={description} onChange={setDescription} rows={3} />
          <RadioGroup
            aria-label="Priority"
            value={priority}
            onChange={(value) => {
              if (isTaskPriority(value)) setPriority(value);
            }}
            className="flex items-center gap-4"
          >
            {TASK_PRIORITIES.map((value) => (
              <Radio key={value} value={value}>
                {PRIORITY_META[value].label}
              </Radio>
            ))}
          </RadioGroup>
          <Input label="Due date" type="date" value={dueDate} onChange={setDueDate} />
        </form>
      </ModalBody>
      <ModalFooter>
        <Button variant="secondary" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID}>
          Create task
        </Button>
      </ModalFooter>
    </>
  );
}
