// delegationApiSlice.js
import { createAsyncThunk } from '@reduxjs/toolkit';
import supabase from '../../SupabaseClient';
import { isAdministrator, isAdminOrSuperAdmin, getUserAllowedDepartments } from '../../utils/roleUtils';

export const insertDelegationDoneAndUpdate = createAsyncThunk(
  'delegation/insertDelegationDoneAndUpdate',
  async ({ selectedDataArray, uploadedImages, imageLocationData }, { rejectWithValue }) => {
    try {
      console.log('Processing submission:', { selectedDataArray, uploadedImages, imageLocationData });

      const results = [];

      for (const taskData of selectedDataArray) {
        try {
          // Step 1: Insert into delegation_done table
          const initialLocation = taskData.image_location_data || (imageLocationData && imageLocationData[taskData.id]) || null;
          const delegationDoneData = {
            task_id: taskData.id || taskData.task_id,
            status: String(taskData.status).toLowerCase() === 'done' ? 'pending' : taskData.status,
            next_extend_date: taskData.next_extend_date || null,
            reason: taskData.reason || '',
            name: taskData.name,
            task_description: taskData.task_description,
            given_by: taskData.given_by,
            duration: taskData.duration || '',
            image_url: taskData.image || taskData.image_url, // Reverted to image_url for delegation_done table
            image_location_data: initialLocation,
            audio_url: taskData.audio_url || null,
            admin_done: false,
          };

          console.log('Inserting into delegation_done:', delegationDoneData);

          const { data: doneDataList, error: doneError } = await supabase
            .from('delegation_done')
            .insert([delegationDoneData])
            .select();

          if (doneError) {
            console.error('Error inserting delegation_done:', doneError);
            throw doneError;
          }

          const doneData = doneDataList && doneDataList.length > 0 ? doneDataList[0] : null;
          console.log('Successfully inserted delegation_done:', doneData);

          // Step 2: Handle image upload if exists (supports single File or File[])
          let imageUrl = taskData.image || taskData.image_url || null;
          let imageUrls = [];
          const rawTaskImages = uploadedImages[taskData.id];
          const taskImages = Array.isArray(rawTaskImages)
            ? rawTaskImages
            : rawTaskImages
            ? [rawTaskImages]
            : [];

          if (taskImages.length > 0) {
            try {
              console.log(`Uploading ${taskImages.length} image(s) for task:`, taskData.id);

              for (const fileItem of taskImages) {
                const timestamp = Date.now() + Math.random().toString(36).substring(2, 7);
                const fileName = `delegation_${taskData.id}_${timestamp}_${fileItem.name}`;

                const { error: uploadError } = await supabase.storage
                  .from('checklist')
                  .upload(fileName, fileItem);

                if (uploadError) {
                  console.error('Image upload error:', uploadError);
                } else {
                  const { data: { publicUrl } } = supabase.storage
                    .from('checklist')
                    .getPublicUrl(fileName);

                  if (publicUrl) {
                    imageUrls.push(publicUrl);
                  }
                }
              }

              if (imageUrls.length > 0) {
                imageUrl = imageUrls[0];

                const locationMeta = taskData.image_location_data || (imageLocationData && imageLocationData[taskData.id]) || null;

                if (doneData) {
                  const { error: updateImageError } = await supabase
                    .from('delegation_done')
                    .update({
                      image_url: imageUrl,
                      image_urls: imageUrls,
                      ...(locationMeta && { image_location_data: locationMeta }),
                    })
                    .eq('id', doneData.id);

                  if (updateImageError) {
                    console.error('Error updating image URLs in delegation_done:', updateImageError);
                  }
                }

                console.log('Images uploaded successfully:', imageUrls);
              }
            } catch (imageError) {
              console.error('Image processing error:', imageError);
            }
          }

          const locationMeta = taskData.image_location_data || (imageLocationData && imageLocationData[taskData.id]) || null;

          // Step 3: Update delegation table based on status
          let delegationUpdate = {
            updated_at: new Date(new Date().getTime() + (330 * 60000)).toISOString().replace('Z', '+05:30'),
            submission_date: new Date(new Date().getTime() + (330 * 60000)).toISOString().replace('Z', '+05:30'),
            image: imageUrl,
            image_urls: imageUrls.length > 0 ? imageUrls : undefined,
            ...(locationMeta && { image_location_data: locationMeta }),
            remarks: taskData.reason
          };

          if (taskData.status === 'done') {
            delegationUpdate.status = 'done';
            delegationUpdate.admin_done = false;
          } else if (taskData.status === 'extend') {
            if (taskData.next_extend_date) {
              delegationUpdate.planned_date = new Date(taskData.next_extend_date).toISOString();
              delegationUpdate.task_start_date = delegationUpdate.planned_date;
              delegationUpdate.status = 'extend';
            }
          }

          console.log('Updating delegation table:', delegationUpdate);

          const { data: updateData, error: updateError } = await supabase
            .from('delegation')
            .update(delegationUpdate)
            .eq('task_id', taskData.id || taskData.task_id)
            .select()
            .maybeSingle();

          if (updateError) {
            console.error('Error updating delegation:', updateError);
            throw updateError;
          }

          results.push({ id: taskData.id, status: 'success', data: updateData, done_id: doneData?.id });
        } catch (taskError) {
          console.error(`Failed to process task ${taskData.id}:`, taskError);
          results.push({ id: taskData.id, status: 'error', error: taskError.message });
        }
      }

      return results;
    } catch (error) {
      console.error('Overall error in insertDelegationDoneAndUpdate:', error);
      return rejectWithValue(error.message);
    }
  }
);

export const fetchDelegationDataSortByDate = async (options = {}) => {
  try {
    const { page, limit, searchTerm } = options || {};
    const isPaginated = typeof page === 'number' && typeof limit === 'number';
    const role = (localStorage.getItem('role') || "").toLowerCase();
    const username = localStorage.getItem('user-name') || "";
    const isFullAdmin = isAdminOrSuperAdmin(role, username);
    const allowedDepartments = getUserAllowedDepartments({ role, username });

    let query = supabase
      .from('delegation')
      .select('*', isPaginated ? { count: 'exact' } : undefined)
      .or('submission_date.is.null,status.neq.done') // Fetch pending tasks (never submitted) OR tasks that are not 'done' (extended)
      .order('planned_date', { ascending: true });

    if (searchTerm && searchTerm.trim()) {
      const term = `%${searchTerm.trim()}%`;
      query = query.or(`task_description.ilike.${term},name.ilike.${term},department.ilike.${term},given_by.ilike.${term}`);
    }

    if (isFullAdmin) {
      // Unrestricted: Admin & Administrator see all data across all departments
    } else if (role === 'hod') {
      if (allowedDepartments && allowedDepartments.length > 0) {
        query = query.in('department', allowedDepartments);
      } else if (username) {
        const { data: reports } = await supabase
          .from("users")
          .select("user_name")
          .eq("reported_by", username);
        const reportingUsers = [username, ...(reports?.map(r => r.user_name) || [])];
        query = query.in('name', reportingUsers);
      }
    } else if (role === 'user' && username) {
      query = query.eq('name', username);
    }

    if (isPaginated) {
      const from = (page - 1) * limit;
      const to = from + limit - 1;
      query = query.range(from, to);
    }

    const { data, error, count } = await query;
    if (error) throw error;

    const rows = (data || []).map(row => ({ ...row, id: row.task_id }));
    if (isPaginated) {
      return { data: rows, totalCount: count || 0 };
    }
    return rows;
  } catch (error) {
    console.log("Error from Supabase fetchDelegationDataSortByDate", error);
    return options?.page ? { data: [], totalCount: 0 } : [];
  }
};

export const fetchDelegation_DoneDataSortByDate = async (options = {}) => {
  try {
    const { page, limit } = options || {};
    const isPaginated = typeof page === 'number' && typeof limit === 'number';
    const role = (localStorage.getItem('role') || "").toLowerCase();
    const username = localStorage.getItem('user-name') || "";
    const isFullAdmin = isAdminOrSuperAdmin(role, username);
    const allowedDepartments = getUserAllowedDepartments({ role, username });

    let doneQuery = supabase
      .from('delegation_done')
      .select('*', isPaginated ? { count: 'exact' } : undefined)
      .order('created_at', { ascending: false });

    if (isPaginated) {
      const from = (page - 1) * limit;
      const to = from + limit - 1;
      doneQuery = doneQuery.range(from, to);
    }

    const { data, error, count } = await doneQuery;

    if (error) throw error;

    const taskIds = data.map(d => d.task_id).filter(id => id);
    let taskDetails = [];
    if (taskIds.length > 0) {
      let detailsQuery = supabase
        .from('delegation')
        .select('*')
        .in('task_id', taskIds);

      if (isFullAdmin) {
        // Unrestricted: Admin & Administrator see all data
      } else if (role === 'hod') {
        if (allowedDepartments && allowedDepartments.length > 0) {
          detailsQuery = detailsQuery.in('department', allowedDepartments);
        }
      } else if (role === 'user' && username) {
        detailsQuery = detailsQuery.eq('name', username);
      }

      const { data: details } = await detailsQuery;
      taskDetails = details || [];
    }

    const taskDetailsMap = new Map(taskDetails.map(t => [t.task_id, t]));
    const filteredDone = !isFullAdmin && (role === 'user' || (role === 'hod' && allowedDepartments && allowedDepartments.length > 0))
      ? (data || []).filter(d => taskDetailsMap.has(d.task_id))
      : (data || []);

    const rows = filteredDone.map(doneItem => {
      const detail = taskDetailsMap.get(doneItem.task_id) || {};
      return {
        ...detail,
        ...doneItem,
        done_id: doneItem.id,
        original_task_id: doneItem.task_id
      };
    });

    if (isPaginated) {
      return { data: rows, totalCount: count || 0 };
    }
    return rows;
  } catch (error) {
    console.log("Error from Supabase fetchDelegation_DoneDataSortByDate", error);
    return options?.page ? { data: [], totalCount: 0 } : [];
  }
};

export const fetchDelegationData = fetchDelegationDataSortByDate;
export const fetchDelegationHistory = fetchDelegation_DoneDataSortByDate;

export const updateDelegationDoneStatus = createAsyncThunk(
  'delegation/updateDelegationDoneStatus',
  async ({ id, taskId }, { rejectWithValue }) => {
    try {
      const username = localStorage.getItem("user-name") || "Admin";
      const now = new Date(new Date().getTime() + (330 * 60000)).toISOString().replace('Z', '+05:30');

      const { data: doneData, error: doneError } = await supabase
        .from('delegation_done')
        .update({
          status: 'done',
          admin_done: true,
          admin_approval_date: now,
          admin_approved_by: username
        })
        .eq('id', id)
        .select()
        .maybeSingle();

      if (doneError) throw doneError;

      if (taskId) {
        await supabase
          .from('delegation')
          .update({
            admin_done: true,
            status: 'done',
            admin_approval_date: now,
            admin_approved_by: username
          })
          .eq('task_id', taskId);
      }

      return doneData;
    } catch (error) {
      return rejectWithValue(error.message);
    }
  }
);

export const fetchPendingApprovals = async () => {
  try {
    const { data: doneData, error } = await supabase
      .from('delegation_done')
      .select('*')
      .in('status', ['pending', 'extend'])
      .order('created_at', { ascending: false });

    if (error) throw error;
    if (!doneData || doneData.length === 0) return [];

    const taskIds = doneData.map(d => d.task_id).filter(id => id);
    let taskDetails = [];
    if (taskIds.length > 0) {
      const { data: details } = await supabase
        .from('delegation')
        .select('*')
        .in('task_id', taskIds);
      taskDetails = details || [];
    }

    return doneData.map(doneItem => {
      const detail = taskDetails.find(t => t.task_id === doneItem.task_id);
      return {
        ...detail,
        ...doneItem,
        done_id: doneItem.id,
        original_task_id: doneItem.task_id
      };
    });
  } catch {
    return [];
  }
};

export const rejectDelegationTask = async (id, taskId, reason) => {
  try {
    // 1. Mark delegation_done as rejected and save the reason
    await supabase
      .from('delegation_done')
      .update({ status: 'rejected', reason: reason })
      .eq('id', id);

    // 2. Reset delegation task to pending so user can see it again
    await supabase
      .from('delegation')
      .update({
        status: 'pending',
        submission_date: null,
        admin_done: false,
        remarks: reason
      })
      .eq('task_id', taskId);

    return { success: true };
  } catch (error) {
    console.error("Error rejecting delegation task:", error);
    throw error;
  }
};